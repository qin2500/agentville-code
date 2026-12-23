export declare const LIVE_PORT: number;
export declare function isolatedEnv(
  env: Readonly<Record<string, string | undefined>>,
  dataDir: string,
): Record<string, string>;
export declare function blockSkillInstall(claudeHome: string, bundledSkills: string): void;
export declare function dataDirProblem(
  dataDir: string,
  homes?: ReadonlyArray<string>,
): string | null;
export declare function portAnswers(port: number): Promise<boolean>;
export declare function realHomeProblem(
  port: number | string,
  answers?: (port: number) => Promise<boolean>,
): Promise<string | null>;
