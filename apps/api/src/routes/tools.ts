import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { lintBdscript } from '@application-bot/bdfd-core/ai/bdscript-validation.js';
import { simulateBdscript } from '@application-bot/bdfd-core/sim/interpreter.js';
import type { SimUser } from '@application-bot/bdfd-core/sim/types.js';
import { currentUser, HttpError, parse } from '../http.js';
import { searchModels } from '../models.js';
import type { Deps } from '../server.js';

const CODE_MAX = 20_000;

export const toolRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    app.get('/api/health', async () => ({ ok: true, rag: deps.rag.isReady }));

    /** Recommended models, plus a search over every model the site can run. */
    app.get('/api/models', async (request) => {
      const { q } = parse(z.object({ q: z.string().max(100).optional() }), request.query);
      const premium = request.access?.premium ?? false;
      const [recommended, all, models] = await Promise.all([
        deps.catalog.recommended(premium),
        deps.catalog.all(),
        deps.settings.get('models')
      ]);
      return {
        defaultModel: models.defaultModel,
        premium,
        recommended,
        results: q !== undefined ? searchModels(all, q) : []
      };
    });

    /** Lint BDScript like `/check-code`. */
    app.post('/api/check', async (request) => {
      const { code } = parse(z.object({ code: z.string().min(1).max(CODE_MAX) }), request.body);
      const index = deps.rag.bdscriptFunctionIndex;
      if (!index.size) throw new HttpError(503, 'unavailable', 'The BDScript function list is unavailable right now.');
      return { diagnostics: lintBdscript(code, index) };
    });

    /** Run BDScript in the simulator like `/simulate`, with the signed-in user as the author. */
    app.post('/api/simulate', async (request) => {
      const body = parse(
        z.object({ code: z.string().min(1).max(CODE_MAX), args: z.string().max(1000).default('') }),
        request.body
      );
      const index = deps.rag.bdscriptFunctionIndex;
      if (!index.size) throw new HttpError(503, 'unavailable', 'The BDScript function list is unavailable right now.');
      const user = currentUser(request);
      const author: SimUser = {
        id: user.id.toString(),
        username: user.username,
        displayName: user.displayName ?? user.username,
        nickname: null,
        avatarUrl: user.avatar ?? ''
      };
      return simulateBdscript(
        body.code,
        {
          author,
          users: new Map([[author.id, author]]),
          channel: { id: '0', name: 'general' },
          guild: { id: deps.config.GUILD_ID, name: 'BDFD', memberCount: 1 },
          args: body.args,
          now: new Date(),
          random: Math.random
        },
        index
      );
    });
  };
