import fs from 'node:fs';
import path from 'node:path';
import { TrelloClient } from './trello.mjs';
import { GitWorktreeManager } from './git-worktree.mjs';
import { runClaudeAgent } from './executors/claude-executor.mjs';
import { runGeminiAgent } from './executors/gemini-executor.mjs';
import { runGeminiCliAgent } from './executors/gemini-cli-executor.mjs';
import { loadEnv } from './config.mjs';
import { createPullRequest } from './github.mjs';
import { sendTelegramNotification } from './telegram.mjs';

function slugify(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')
    .slice(0, 30);
}

class AIRunnerDaemon {
  constructor(options = {}) {
    this.pollIntervalMs = options.pollIntervalMs || 20000;
    this.runOnce = options.runOnce || false;
    this.stateFile = path.resolve(process.cwd(), '.ai-runner-state.json');
    this.trello = new TrelloClient();
    this.git = new GitWorktreeManager();
    this.state = this.loadState();
    // Máximo de tarjetas ejecutándose a la vez (AI_RUNNER_MAX_CONCURRENT en .env.local, por defecto 2)
    this.maxConcurrent = options.maxConcurrent || Number(loadEnv().AI_RUNNER_MAX_CONCURRENT) || 2;
    this.running = new Set(); // ids de tarjetas en curso
    this.attempted = new Set(); // ids de tarjetas lanzadas en este proceso (no se relanzan)
    this.isScanning = false;
  }

  loadState() {
    if (fs.existsSync(this.stateFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      } catch {
        return { processedCards: {} };
      }
    }
    return { processedCards: {} };
  }

  saveState() {
    fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2), 'utf8');
  }

  async discoverBoardMap() {
    const lists = await this.trello.getLists();
    const map = {
      modelLists: {}, // name -> listId
      reviewListId: null,
      backlogListId: null,
      doneListId: null,
    };

    const targetModels = ['opus', 'sonet', 'haiku', 'neon', 'carbon', 'helium', 'hydrogen'];

    for (const list of lists) {
      const name = list.name.trim().toLowerCase();
      if (targetModels.includes(name)) {
        map.modelLists[name] = list.id;
      } else if (name.includes('revision') || name.includes('revisión')) {
        map.reviewListId = list.id;
      } else if (name.includes('backlog')) {
        map.backlogListId = list.id;
      } else if (name.includes('finalizada') || name.includes('done')) {
        map.doneListId = list.id;
      }
    }

    console.log('\n📋 Mapeo de columnas de Trello detectado:');
    console.log('----------------------------------------------------');
    for (const [model, listId] of Object.entries(map.modelLists)) {
      console.log(`  🤖 Modelo [${model}] -> Columna ID: ${listId}`);
    }
    console.log(`  👀 Revisión -> Columna ID: ${map.reviewListId || 'No encontrada'}`);
    console.log(`  📦 Backlog -> Columna ID: ${map.backlogListId || 'No encontrada'}`);
    console.log('----------------------------------------------------\n');

    return map;
  }

  async processCard(card, model, boardMap) {
    const cardShortId = card.idShort || card.id.slice(-6);
    const branchName = `ai/${model}/hu-${cardShortId}-${slugify(card.name)}`;
    console.log(`\n======================================================`);
    console.log(`🎯 TAREA DETECTADA PARA [${model.toUpperCase()}]: "${card.name}"`);
    console.log(`🏷️ Tarjeta ID: ${card.id} | Rama: ${branchName}`);
    console.log(`======================================================\n`);

    try {
      await this.trello.addComment(
        card.id,
        `🤖 El agente **${model.toUpperCase()}** ha iniciado el desarrollo autónomo.\n🌿 Rama asignada: \`${branchName}\``
      );
    } catch (e) {
      console.warn(`No se pudo enviar comentario inicial a Trello: ${e.message}`);
    }

    // 1. Crear o reutilizar entorno aislado con Git Worktree
    let worktreePath = null;
    try {
      worktreePath = this.git.createWorktree(branchName);

      const prompt = `HISTORIA DE USUARIO: ${card.name}
DESCRIPCIÓN Y REQUISITOS:
${card.desc || 'Sin descripción adicional. Analiza el título e implementa la solución siguiendo las mejores prácticas del repositorio.'}

REGLAS DE TRABAJO ESTRICTAS:
1. OBLIGATORIO: Lee y sigue estrictamente las reglas de "AGENTS.md" en la raíz del repositorio (arquitectura feature-first, shared/ui, types, todo en español).
2. RAMA BASE OBLIGATORIA: Tu rama de trabajo y tu worktree se crean SIEMPRE desde "origin/master" (remoto actualizado tras "git fetch origin master"), NUNCA desde la rama "master" local. Si necesitas comparar o sincronizar contra la rama principal, usa siempre "origin/master".
3. Analiza el código actual en este repositorio antes de hacer cambios.
4. Escribe código TypeScript/React limpio y tipado, sin romper la arquitectura existente.
5. CONTROL DE CALIDAD: Asegúrate de que "npm run build" compile sin errores antes de finalizar.
6. Trabaja de forma 100% autónoma.
7. OBLIGATORIO: Cuando termines de implementar y verificar el código, crea un archivo llamado "AI_SUMMARY.md" en la raíz del proyecto explicando detalladamente:
   - Resumen claro de la solución implementada.
   - Lista de archivos modificados o creados y por qué.
   - Cómo puede el usuario probar o revisar tu solución.`;

      // 2. Ejecutar el agente correspondiente
      let result = null;
      if (['opus', 'sonet', 'haiku'].includes(model)) {
        result = await runClaudeAgent({ model, prompt, worktreePath });
      } else {
        result = loadEnv().AI_RUNNER_GEMINI_MODE === 'api'
          ? await runGeminiAgent({ model, prompt, worktreePath })
          : await runGeminiCliAgent({ model, prompt, worktreePath, cardTitle: card.name });
      }

      if (!result.success) {
        console.warn(`❌ El agente ${model} no pudo completar la tarea. Se conserva el worktree para no perder cambios.`);
        await this.trello.addComment(
          card.id,
          `⚠️ **${model.toUpperCase()}** no pudo completar la tarea en este intento (${result.error || 'error'}).\n` +
          `El worktree se ha conservado en \`${worktreePath}\` para poder reanudar.`
        );
        worktreePath = null;
        return;
      }

      // Leer el archivo de resumen AI_SUMMARY.md si el agente lo generó
      const summaryFilePath = path.resolve(worktreePath, 'AI_SUMMARY.md');
      let aiExplanation = '';
      if (fs.existsSync(summaryFilePath)) {
        aiExplanation = fs.readFileSync(summaryFilePath, 'utf8').trim();
        try { fs.unlinkSync(summaryFilePath); } catch {}
      }

      // 3. Comprobar si hubo cambios y hacer commit & push
      const hasChanges = this.git.hasChanges(worktreePath);
      const changedFiles = this.git.getChangedFilesList(worktreePath);
      let pushed = false;

      if (hasChanges) {
        const commitMsg = `feat(ai-${model}): ${card.name}\n\nResuelve tarjeta Trello: ${card.url || card.name}`;
        pushed = this.git.commitAndPush(worktreePath, branchName, commitMsg);
      } else {
        console.log(`ℹ️ No se detectaron cambios en el código para la tarea.`);
      }

      // 4. Crear Pull Request en GitHub hacia master si hubo push
      let prUrl = null;
      if (pushed) {
        console.log(`🐙 Creando Pull Request en GitHub hacia master...`);
        const prBody = `## 🤖 Tarea resuelta por: ${model.toUpperCase()}\n\n` +
          `**Tarjeta de Trello:** [${card.name}](${card.url || ''})\n\n` +
          (aiExplanation ? `### 📝 Resumen técnico:\n${aiExplanation}\n\n` : '') +
          (changedFiles ? `### 📁 Archivos afectados:\n\`\`\`\n${changedFiles}\n\`\`\`\n` : '');

        const prResult = await createPullRequest({
          title: `[${model.toUpperCase()}] ${card.name}`,
          headBranch: branchName,
          baseBranch: 'master',
          body: prBody,
        });
        prUrl = prResult.prUrl;
      }

      // 5. Mover la tarjeta a "En revisión"
      if (boardMap.reviewListId) {
        console.log(`📦 Moviendo tarjeta a la columna "En revisión"...`);
        await this.trello.moveCard(card.id, boardMap.reviewListId);
      }

      // 6. Añadir comentario final detallado con el informe completo en Trello
      let commentMsg = `🎉 **${model.toUpperCase()} ha completado la tarea**\n\n` +
        `🌿 **Rama de trabajo:** \`${branchName}\`\n\n`;

      if (prUrl) {
        commentMsg += `🔗 **Pull Request en GitHub:** ${prUrl}\n\n`;
      }

      if (aiExplanation) {
        commentMsg += `### 📋 Explicación de los cambios:\n${aiExplanation}\n\n`;
      } else if (result.summary) {
        commentMsg += `### 📋 Resumen:\n${result.summary}\n\n`;
      }

      if (changedFiles) {
        commentMsg += `### 📁 Archivos modificados:\n\`\`\`\n${changedFiles}\n\`\`\`\n\n`;
      }

      if (pushed) {
        commentMsg += `🚀 **Estado:** Rama subida a GitHub y Pull Request listo para revisión.\n`;
      } else if (!hasChanges) {
        commentMsg += `ℹ️ **Nota:** El agente revisó los requisitos pero no requirió cambios en código.\n`;
      }

      await this.trello.addComment(card.id, commentMsg);

      // 7. Enviar notificación instantánea a Telegram
      await sendTelegramNotification({
        title: card.name,
        model,
        branchName,
        prUrl,
        summary: aiExplanation || result.summary || 'Tarea completada exitosamente y Pull Request creado.',
      });

      // Registrar en el estado local
      this.state.processedCards[card.id] = {
        title: card.name,
        model,
        branchName,
        prUrl,
        completedAt: new Date().toISOString(),
      };
      this.saveState();
    } catch (err) {
      console.error(`❌ Error procesando tarjeta ${card.name}:`, err);
      try {
        await this.trello.addComment(card.id, `⚠️ Error en la ejecución autónoma de ${model}: ${err.message}`);
      } catch {}
    } finally {
      // 8. Limpieza segura del worktree
      if (worktreePath) {
        this.git.removeWorktree(worktreePath, branchName);
      }
    }
  }

  // Revisa las columnas de agentes y lanza en paralelo las tarjetas pendientes
  // hasta llenar los huecos libres (maxConcurrent). Devuelve las tareas lanzadas.
  async tick(boardMap) {
    if (this.isScanning) return [];
    this.isScanning = true;
    const started = [];

    try {
      for (const [model, listId] of Object.entries(boardMap.modelLists)) {
        const cards = await this.trello.getCardsInList(listId);
        for (const card of cards) {
          if (this.state.processedCards[card.id] || this.attempted.has(card.id)) {
            continue;
          }
          if (this.running.size >= this.maxConcurrent) {
            return started;
          }
          this.attempted.add(card.id);
          this.running.add(card.id);
          console.log(`🧵 Lanzando "${card.name}" (${this.running.size}/${this.maxConcurrent} en curso)`);
          started.push(
            this.processCard(card, model, boardMap)
              .catch((err) => console.error(`❌ Error inesperado con "${card.name}":`, err))
              .finally(() => this.running.delete(card.id))
          );
        }
      }
    } catch (err) {
      console.error('Error en el ciclo del daemon:', err.message);
    } finally {
      this.isScanning = false;
    }

    return started;
  }

  async start() {
    console.log('🚀 Iniciando AI Runner Daemon (Trello -> Multi-Agent Swarm)...');
    const boardMap = await this.discoverBoardMap();

    console.log(`⚙️ Máximo de tareas en paralelo: ${this.maxConcurrent}`);

    if (this.runOnce) {
      console.log('🔍 Ejecutando comprobación única (--once)...');
      // Espera a que terminen las lanzadas y vuelve a mirar hasta que no quede nada pendiente
      let started;
      do {
        started = await this.tick(boardMap);
        await Promise.all(started);
      } while (started.length > 0);
      console.log('🏁 Comprobación completada.');
      return;
    }

    console.log(`⏱️ Vigilando tablero cada ${this.pollIntervalMs / 1000}s. Presiona Ctrl+C para detener.\n`);
    await this.tick(boardMap);

    setInterval(() => {
      this.tick(boardMap);
    }, this.pollIntervalMs);
  }
}

const isOnce = process.argv.includes('--once');
const daemon = new AIRunnerDaemon({ runOnce: isOnce });
daemon.start().catch((err) => {
  console.error('Fallo fatal al iniciar el daemon:', err);
  process.exit(1);
});
