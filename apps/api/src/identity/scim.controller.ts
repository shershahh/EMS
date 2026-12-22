// API-009 /scim/v2/Users (GET list, POST), API-010 /scim/v2/Users/{id} (GET, PUT, PATCH, DELETE),
// API-011 /scim/v2/Groups[/{id}] (R0 LLD §7.1, §5.4.2 SCIM). Authentication is the bearer credential mapped to a
// tenant (ADR-005); errors use the RFC 7644 error envelope with `application/scim+json`. Requires the parser for
// `application/scim+json` bodies (see `registerScimContentType`).
import {
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  Body,
} from '@nestjs/common';
import type { FastifyInstance, FastifyReply } from 'fastify';

import { ScimError, ifMatchVersions, toScimError } from '@ems/identity';

import { IDENTITY_DEPS } from './auth.controller.js';
import type { IdentityApiDeps } from './identity-deps.js';

export const SCIM_CONTENT_TYPE = 'application/scim+json';

/** Teaches Fastify to parse `application/scim+json` request bodies as JSON (call once at bootstrap). */
export function registerScimContentType(app: FastifyInstance): void {
  app.addContentTypeParser(SCIM_CONTENT_TYPE, { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, body === '' ? {} : JSON.parse(body as string));
    } catch {
      done(new ScimError(400, 'invalidSyntax', 'Body is not valid JSON'), undefined);
    }
  });
}

type Resource = { meta?: { version?: string } } & Record<string, unknown>;

@Controller('scim/v2')
export class ScimController {
  constructor(@Inject(IDENTITY_DEPS) private readonly d: IdentityApiDeps) {}

  /** Runs `fn` with the credential's tenant context and writes either the result or the SCIM error. */
  private async run(
    h: Record<string, unknown>,
    reply: FastifyReply,
    ok: number,
    fn: (
      ctx: Awaited<ReturnType<IdentityApiDeps['scim']['authenticate']>>,
    ) => Promise<Resource | undefined>,
  ): Promise<void> {
    void reply.header('content-type', SCIM_CONTENT_TYPE);
    try {
      const m = /^Bearer (\S+)$/.exec(
        typeof h['authorization'] === 'string' ? h['authorization'] : '',
      );
      if (!m?.[1]) throw new ScimError(401, undefined, 'Authentication failed');
      const ctx = await this.d.scim.authenticate(m[1], this.d.newCorrelationId());
      const out = await fn(ctx);
      void reply.status(ok);
      const v = out?.meta?.version;
      if (v) void reply.header('etag', v);
      if (out === undefined) void reply.send();
      else void reply.send(out);
    } catch (e) {
      const err = toScimError(e);
      void reply.status(err.status);
      void reply.send(err.body());
    }
  }

  // ------------------------------------------------------------------------------------------------- Users
  @Get('Users')
  listUsers(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 200, (ctx) => this.d.scim.listUsers(ctx, q) as Promise<Resource>);
  }

  @Post('Users')
  createUser(
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 201, async (ctx) => {
      const r = (await this.d.scim.createUser(ctx, body)) as Resource;
      void reply.header('location', `/scim/v2/Users/${String(r['id'])}`);
      return r;
    });
  }

  @Get('Users/:id')
  getUser(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 200, (ctx) => this.d.scim.getUser(ctx, id) as Promise<Resource>);
  }

  @Put('Users/:id')
  replaceUser(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ) {
    return this.run(
      h,
      reply,
      200,
      async (ctx) =>
        (await this.d.scim.replaceUser(
          ctx,
          id,
          body,
          ifMatchVersions(h['if-match'] as string | undefined),
        )) as Resource,
    );
  }

  @Patch('Users/:id')
  patchUser(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ) {
    return this.run(
      h,
      reply,
      200,
      async (ctx) =>
        (await this.d.scim.patchUser(
          ctx,
          id,
          body,
          ifMatchVersions(h['if-match'] as string | undefined),
        )) as Resource,
    );
  }

  @Delete('Users/:id')
  deleteUser(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 204, async (ctx) => {
      await this.d.scim.deleteUser(ctx, id, ifMatchVersions(h['if-match'] as string | undefined));
      return undefined;
    });
  }

  // ------------------------------------------------------------------------------------------------ Groups
  @Get('Groups')
  listGroups(
    @Headers() h: Record<string, unknown>,
    @Query() q: Record<string, string | undefined>,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 200, (ctx) => this.d.scim.listGroups(ctx, q) as Promise<Resource>);
  }

  @Post('Groups')
  createGroup(
    @Headers() h: Record<string, unknown>,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 201, async (ctx) => {
      const r = (await this.d.scim.createGroup(ctx, body)) as Resource;
      void reply.header('location', `/scim/v2/Groups/${String(r['id'])}`);
      return r;
    });
  }

  @Get('Groups/:id')
  getGroup(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 200, (ctx) => this.d.scim.getGroup(ctx, id) as Promise<Resource>);
  }

  @Put('Groups/:id')
  replaceGroup(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ) {
    return this.run(
      h,
      reply,
      200,
      (ctx) => this.d.scim.replaceGroup(ctx, id, body) as Promise<Resource>,
    );
  }

  @Patch('Groups/:id')
  patchGroup(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ) {
    return this.run(
      h,
      reply,
      200,
      (ctx) => this.d.scim.patchGroup(ctx, id, body) as Promise<Resource>,
    );
  }

  @Delete('Groups/:id')
  deleteGroup(
    @Headers() h: Record<string, unknown>,
    @Param('id') id: string,
    @Res() reply: FastifyReply,
  ) {
    return this.run(h, reply, 204, async (ctx) => {
      await this.d.scim.deleteGroup(ctx, id);
      return undefined;
    });
  }
}
