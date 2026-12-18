import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TurnEvent } from '../lib/types';

export const EVAL_DIR = path.dirname(fileURLToPath(import.meta.url));
export const TRACES_DIR = path.join(EVAL_DIR, 'traces');
export const RESULTS_DIR = path.join(EVAL_DIR, 'results');

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Fixed layout per run:
 *   run.json, prompt.system.txt, prompt.user.txt, events.jsonl, proposals.json,
 *   steps/NN-model.json (request, response, tokens, ms), steps/NN-<tool>-<k>.json (args, result, ms)
 */
export async function writeTrace(input: {
  runId: string;
  run: Record<string, unknown>;
  systemPrompt: string;
  userPrompt: string;
  events: TurnEvent[];
  proposals: unknown[];
  baseDir?: string;
}): Promise<string> {
  const dir = path.join(input.baseDir ?? TRACES_DIR, input.runId);
  await mkdir(path.join(dir, 'steps'), { recursive: true });
  await writeFile(path.join(dir, 'run.json'), JSON.stringify(input.run, null, 2));
  await writeFile(path.join(dir, 'prompt.system.txt'), input.systemPrompt);
  await writeFile(path.join(dir, 'prompt.user.txt'), input.userPrompt);
  await writeFile(path.join(dir, 'events.jsonl'), input.events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  await writeFile(path.join(dir, 'proposals.json'), JSON.stringify(input.proposals, null, 2));

  const at = (event: TurnEvent) => new Date(event.createdAt).getTime();
  const requestByStep = new Map<number, TurnEvent>();
  const toolCallById = new Map<string, TurnEvent>();
  const toolCounts = new Map<string, number>();
  for (const event of input.events) {
    const payload = event.payload as Record<string, unknown>;
    if (event.type === 'model.request') requestByStep.set(Number(payload.step), event);
    if (event.type === 'tool.call') toolCallById.set(String(payload.toolCallId), event);
  }
  for (const event of input.events) {
    const payload = event.payload as Record<string, unknown>;
    if (event.type === 'model.response') {
      const step = Number(payload.step);
      const request = requestByStep.get(step);
      await writeFile(
        path.join(dir, 'steps', `${pad(step)}-model.json`),
        JSON.stringify(
          {
            step,
            request: request?.payload ?? null,
            response: { content: payload.content, toolCalls: payload.toolCalls },
            usage: payload.usage,
            ms: request ? at(event) - at(request) : null,
          },
          null,
          2,
        ),
      );
    } else if (event.type === 'tool.result') {
      const name = String(payload.name);
      const k = (toolCounts.get(name) ?? 0) + 1;
      toolCounts.set(name, k);
      const call = toolCallById.get(String(payload.toolCallId));
      await writeFile(
        path.join(dir, 'steps', `${pad(Number(payload.step))}-${name}-${k}.json`),
        JSON.stringify(
          {
            step: payload.step,
            name,
            args: (call?.payload as Record<string, unknown> | undefined)?.args ?? null,
            ok: payload.ok,
            error: payload.error ?? null,
            result: payload.result,
            ms: call ? at(event) - at(call) : null,
          },
          null,
          2,
        ),
      );
    }
  }
  return dir;
}
