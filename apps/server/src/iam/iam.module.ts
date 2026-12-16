import { Global, Module, type DynamicModule, type Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigurationModule } from '../configuration/configuration.module.js';
import { MirrorModule } from '../mirror/mirror.module.js';
import { AccessGuard } from './access.guard.js';
import { AccountPhotoController } from './account-photo.controller.js';
import { AccountPhotoRepository } from './account-photo.repository.js';
import { AccountPhotoService } from './account-photo.service.js';
import { AccountRepository } from './account.repository.js';
import { AccountService } from './account.service.js';
import { AuditService } from './audit.service.js';
import { AuthController } from './auth.controller.js';
import { AppConfigService } from './app-config.service.js';
import { ServerCodeController } from './server-code.controller.js';
import { ServerCodeGuard } from './server-code.guard.js';
import { ServerCodeRepository } from './server-code.repository.js';
import { ServerCodeService } from './server-code.service.js';
import { ForceConfigRepository } from '../force-config/force-config.repository.js';
import { AuthService } from './auth.service.js';
import { assertSafeAuthConfig, type AuthConfig } from './auth-config.js';
import { DrizzleExternalAccountLinks } from './drizzle-external-account-links.js';
import { AUTH_CONFIG, EXTERNAL_ACCOUNT_LINKS, EXTERNAL_IDENTITY_VERIFIER, PASSWORD_HASHER } from './iam-tokens.js';
import { Argon2idPasswordHasher } from './password-hasher.js';
import { PolicyService } from './policy.service.js';
import { SankhyaIdentityVerifier } from './sankhya-identity-verifier.js';
import { SessionRepository } from './session.repository.js';
import { ThrottleRepository } from './throttle.repository.js';

/**
 * Identity and access (RF-IAM, AUTH-1..4 PROPOSED): accounts, sessions, throttling, audit, the
 * central policy and the global access guard. Registered in the API process only.
 */
@Global()
@Module({})
export class IamModule {
  static register(config: AuthConfig): DynamicModule {
    // AUTH-14: the authentication module cannot start without its configuration.
    if (config === undefined || config === null) throw new Error('AUTH_CONFIG is required: the authentication module does not start without it (AUTH-14).');
    assertSafeAuthConfig(config);
    const external = config.externalLogin;
    // Directory login is wired only when explicitly enabled WITH a verifier endpoint; otherwise the optional ports stay
    // absent and `loginExternal` fails closed. Only `EXTERNAL_LOGIN_ENABLED=1` turns it on (`authConfigFromEnv`).
    const externalProviders: Provider[] =
      external?.enabled === true && external.verifier !== undefined
        ? [
            {
              provide: EXTERNAL_IDENTITY_VERIFIER,
              useValue: new SankhyaIdentityVerifier({ url: external.verifier.url, sharedSecret: external.verifier.sharedSecret }),
            },
            { provide: EXTERNAL_ACCOUNT_LINKS, useClass: DrizzleExternalAccountLinks },
          ]
        : [];
    return {
      module: IamModule,
      imports: [ConfigurationModule, MirrorModule],
      controllers: [AuthController, AccountPhotoController, ServerCodeController],
      providers: [
        { provide: AUTH_CONFIG, useValue: config },
        { provide: PASSWORD_HASHER, useValue: new Argon2idPasswordHasher(config.passwordHash) },
        AccountRepository,
        AccountPhotoRepository,
        AccountPhotoService,
        SessionRepository,
        ServerCodeRepository,
        ServerCodeService,
        ForceConfigRepository,
        AppConfigService,
        ThrottleRepository,
        AuditService,
        AuthService,
        AccountService,
        PolicyService,
        ...externalProviders,
        // Global guards, in this order: the server code first (before any auth logic), then the default-deny access guard.
        { provide: APP_GUARD, useClass: ServerCodeGuard },
        { provide: APP_GUARD, useClass: AccessGuard },
      ],
      exports: [AuthService, AccountService, AccountRepository, PolicyService, AuditService, ServerCodeService, ThrottleRepository],
    };
  }
}
