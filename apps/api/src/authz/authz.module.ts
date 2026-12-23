// Nest wiring of the authz API. The integrator supplies `AUTHZ_DEPS` (the `AuthzModule` built with
// `createAuthzModule` plus the request-principal accessor) from the composition root.
import { Module, type DynamicModule } from '@nestjs/common';

import {
  AUTHZ_DEPS,
  AuthzController,
  AuthzNestGuard,
  type AuthzApiDeps,
} from './authz.controller.js';

@Module({})
export class AuthzApiModule {
  static register(deps: AuthzApiDeps): DynamicModule {
    return {
      module: AuthzApiModule,
      controllers: [AuthzController],
      providers: [{ provide: AUTHZ_DEPS, useValue: deps }, AuthzNestGuard],
      exports: [AUTHZ_DEPS],
    };
  }
}
