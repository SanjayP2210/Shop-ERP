import "reflect-metadata";
import { applyDecorators } from "@nestjs/common";
import { Transform, Type, plainToInstance } from "class-transformer";
import {
  IsIn,
  IsInt,
  Matches,
  Max,
  Min,
  MinLength,
  Validate,
  type ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
  validateSync,
} from "class-validator";

const NODE_ENVIRONMENTS = ["development", "test", "production"] as const;
const LOG_LEVELS = ["fatal", "error", "warn", "log", "debug", "verbose"] as const;

@ValidatorConstraint({ name: "allowedOrigin" })
class AllowedOrigin implements ValidatorConstraintInterface {
  validate(value: string, { object }: ValidationArguments): boolean {
    if (!URL.canParse(value)) return false;
    const { origin, protocol } = new URL(value);
    const production = (object as Environment).NODE_ENV === "production";
    return origin === value && (protocol === "https:" || (protocol === "http:" && !production));
  }

  defaultMessage(): string {
    return "CORS_ORIGIN must list exact origins such as https://app.example.com, without wildcards or paths; production requires https";
  }
}

const SECONDS = { s: 1, m: 60, h: 3_600, d: 86_400 };

/** A duration such as `15m` in the environment, a number of seconds in the application. */
function Duration(name: string, max: string): PropertyDecorator {
  const toSeconds = (value: string): number => {
    const [, amount, unit] = /^(\d{1,6})([smhd])$/.exec(value) ?? [];
    return Number(amount) * SECONDS[unit as keyof typeof SECONDS];
  };
  return applyDecorators(
    Transform(({ value }: { value: string }) => {
      const seconds = toSeconds(value);
      return seconds > 0 && seconds <= toSeconds(max) ? seconds : Number.NaN;
    }),
    IsInt({ message: `${name} must be a duration of at most ${max}, such as 30s, 15m, 12h or 7d` }),
  );
}

/**
 * Validated application settings. Properties are named after their variables, so
 * that validation errors name the variable to fix. Messages never include values.
 */
export class Environment {
  @IsIn(NODE_ENVIRONMENTS)
  readonly NODE_ENV!: (typeof NODE_ENVIRONMENTS)[number];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  readonly PORT: number = 3000;

  @Matches(/^[a-z0-9-]+(\/[a-z0-9-]+)*$/, {
    message: "API_PREFIX must be a lowercase path without leading or trailing slashes, such as api",
  })
  readonly API_PREFIX: string = "api";

  @Matches(/^postgres(ql)?:\/\/\S+$/, { message: "DATABASE_URL must be a postgresql:// connection string" })
  readonly DATABASE_URL!: string;

  /** Comma-separated in the environment. Empty disables cross-origin access. */
  @Transform(({ value }: { value: string }) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  @Validate(AllowedOrigin, { each: true })
  readonly CORS_ORIGIN: string[] = [];

  /** Reverse proxies in front of the application that add to `X-Forwarded-For`. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(5)
  readonly TRUST_PROXY_HOPS: number = 0;

  /** Signs access tokens. Changing it only makes clients refresh, because sessions do not depend on it. */
  @MinLength(32, { message: "JWT_ACCESS_SECRET must be a random value of at least 32 characters" })
  readonly JWT_ACCESS_SECRET!: string;

  @Duration("JWT_ACCESS_EXPIRES_IN", "1h")
  readonly JWT_ACCESS_EXPIRES_IN: number = 15 * SECONDS.m;

  /** Lifetime of a refresh token, and so how long a session may stay unused. */
  @Duration("JWT_REFRESH_EXPIRES_IN", "30d")
  readonly JWT_REFRESH_EXPIRES_IN: number = 7 * SECONDS.d;

  /** Lifetime of a session however much it is used, counted from sign-in. */
  @Duration("SESSION_ABSOLUTE_EXPIRES_IN", "30d")
  readonly SESSION_ABSOLUTE_EXPIRES_IN: number = 30 * SECONDS.d;

  @Duration("PASSWORD_RESET_EXPIRES_IN", "24h")
  readonly PASSWORD_RESET_EXPIRES_IN: number = 30 * SECONDS.m;

  @IsIn(LOG_LEVELS)
  readonly LOG_LEVEL: (typeof LOG_LEVELS)[number] = "log";
}

export class EnvironmentError extends Error {}

export function parseEnvironment(variables: NodeJS.ProcessEnv): Environment {
  const environment = plainToInstance(Environment, variables);
  // "whitelist" drops every other process variable, which may hold unrelated secrets.
  const errors = validateSync(environment, { whitelist: true });
  if (errors.length > 0) {
    const problems = errors.flatMap((error) => Object.values(error.constraints ?? {}));
    throw new EnvironmentError(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return environment;
}

/** Reads the process environment, plus .env outside tests. Existing variables win over .env. */
export function loadEnvironment(): Environment {
  if (process.env.NODE_ENV !== "test") {
    try {
      process.loadEnvFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return parseEnvironment(process.env);
}
