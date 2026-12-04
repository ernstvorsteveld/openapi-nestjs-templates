import 'reflect-metadata';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';

export interface GenerateAndCompileOptions {
  fixturePath?: string;
  stringEnums?: boolean;
  templatesDir?: string;
}

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly succeeded: boolean;
  readonly output: string;
}

export interface GeneratedModelsContext {
  readonly tempDir: string;
  readonly generatedDir: string;
  readonly modelsDir: string;
  readonly compiledDir: string;
  readonly compiledModelsDir: string;
  readonly generation: CommandResult;
  readonly compilation: CommandResult;
  listModelFiles(): string[];
  readModelFile(fileName: string): string;
  readAllModelFiles(): Record<string, string>;
  loadModels(): Record<string, unknown>;
  loadModelModule(fileName: string): Record<string, unknown>;
  cleanup(): void;
}

const TMP_BASE_DIR_NAME = '.tmp-test-gen';

function resolveLocalBinary(workspaceRoot: string, binName: string): string {
  const executable = process.platform === 'win32' ? `${binName}.cmd` : binName;
  return path.join(workspaceRoot, 'node_modules', '.bin', executable);
}

function runProcess(command: string, args: string[], cwd: string): CommandResult {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env },
  });

  if (result.error) {
    throw new Error(`Failed to execute ${command}: ${result.error.message}`);
  }

  const exitCode = result.status ?? 1;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const output = [stdout, stderr].filter((part) => part.trim().length > 0).join('\n');

  return {
    exitCode,
    stdout,
    stderr,
    succeeded: exitCode === 0,
    output,
  };
}

function assertPathInside(parentDir: string, candidatePath: string): void {
  const relative = path.relative(parentDir, candidatePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Path escapes allowed directory: ${candidatePath}`);
  }
}

function resolveGeneratedModelsSubdir(generatedDir: string): string {
  const singularDir = path.join(generatedDir, 'model');
  if (fs.existsSync(singularDir) && fs.statSync(singularDir).isDirectory()) {
    return 'model';
  }

  const pluralDir = path.join(generatedDir, 'models');
  if (fs.existsSync(pluralDir) && fs.statSync(pluralDir).isDirectory()) {
    return 'models';
  }

  throw new Error(
    `Generated models directory not found under ${generatedDir} (expected "model/" or "models/").`,
  );
}

function resolveCompiledBarrel(compiledModelsDir: string): string {
  for (const candidate of ['models.js', 'index.js']) {
    const candidatePath = path.join(compiledModelsDir, candidate);
    if (fs.existsSync(candidatePath)) {
      return candidatePath;
    }
  }

  throw new Error(
    `Compiled models barrel file not found under ${compiledModelsDir} (expected "models.js" or "index.js").`,
  );
}

function clearModuleCacheUnder(req: ReturnType<typeof createRequire>, rootDir: string): void {
  const prefix = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`;
  for (const cacheKey of Object.keys(req.cache)) {
    if (cacheKey === rootDir || cacheKey.startsWith(prefix)) {
      delete req.cache[cacheKey];
    }
  }
}

export function generateAndCompileModels(
  options: GenerateAndCompileOptions = {},
): GeneratedModelsContext {
  const workspaceRoot = process.cwd();
  const fixturePath = path.resolve(
    options.fixturePath ?? path.join(workspaceRoot, 'test', 'fixtures', 'openapi-models.yaml'),
  );
  const templatesDir = path.resolve(
    options.templatesDir ?? path.join(workspaceRoot, 'templates'),
  );
  const stringEnums = options.stringEnums ?? false;

  assertPathInside(workspaceRoot, fixturePath);
  assertPathInside(workspaceRoot, templatesDir);

  if (!fs.existsSync(fixturePath)) {
    throw new Error(`OpenAPI fixture file not found: ${fixturePath}`);
  }
  if (!fs.existsSync(templatesDir)) {
    throw new Error(`Templates directory not found: ${templatesDir}`);
  }

  const openapiGeneratorBin = resolveLocalBinary(workspaceRoot, 'openapi-generator-cli');
  const tscBin = resolveLocalBinary(workspaceRoot, 'tsc');

  if (!fs.existsSync(openapiGeneratorBin)) {
    throw new Error(`Local openapi-generator-cli binary not found: ${openapiGeneratorBin}`);
  }
  if (!fs.existsSync(tscBin)) {
    throw new Error(`Local tsc binary not found: ${tscBin}`);
  }

  const tmpBaseDir = path.join(workspaceRoot, TMP_BASE_DIR_NAME);
  fs.mkdirSync(tmpBaseDir, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(tmpBaseDir, 'run-'));
  const generatedDir = path.join(tempDir, 'generated');
  const compiledDir = path.join(tempDir, 'compiled');

  const cleanup = (): void => {
    const req = createRequire(path.join(workspaceRoot, 'package.json'));
    clearModuleCacheUnder(req, compiledDir);
    fs.rmSync(tempDir, { recursive: true, force: true });
    try {
      if (fs.existsSync(tmpBaseDir) && fs.readdirSync(tmpBaseDir).length === 0) {
        fs.rmdirSync(tmpBaseDir);
      }
    } catch {
      // Ignore concurrent cleanup of the shared workspace temp root.
    }
  };

  try {
    const generatorArgs = [
      'generate',
      '-g',
      'typescript-nestjs-server',
      '-i',
      fixturePath,
      '-o',
      generatedDir,
      '-t',
      templatesDir,
    ];
    if (stringEnums) {
      generatorArgs.push('--additional-properties=stringEnums=true');
    }

    const generation = runProcess(openapiGeneratorBin, generatorArgs, tempDir);
    if (!generation.succeeded) {
      throw new Error(
        `openapi-generator-cli failed (exit code ${generation.exitCode}):\n${generation.output}`,
      );
    }

    const modelsSubdir = resolveGeneratedModelsSubdir(generatedDir);
    const modelsDir = path.join(generatedDir, modelsSubdir);
    const compiledModelsDir = path.join(compiledDir, modelsSubdir);

    const modelFiles = fs
      .readdirSync(modelsDir)
      .filter((entry) => entry.endsWith('.ts'))
      .sort();

    if (modelFiles.length === 0) {
      throw new Error(`No TypeScript model files were generated under ${modelsDir}.`);
    }

    const tsconfigModelsPath = path.join(tempDir, 'tsconfig.models.json');
    const tsconfigModels = {
      compilerOptions: {
        target: 'ES2022',
        module: 'CommonJS',
        moduleResolution: 'node',
        strict: true,
        strictNullChecks: true,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        esModuleInterop: true,
        skipLibCheck: true,
        rootDir: generatedDir,
        outDir: compiledDir,
      },
      files: modelFiles.map((fileName) => path.join(modelsDir, fileName)),
    };
    fs.writeFileSync(tsconfigModelsPath, JSON.stringify(tsconfigModels, null, 2), 'utf8');

    const compilation = runProcess(tscBin, ['-p', tsconfigModelsPath], workspaceRoot);

    const listModelFiles = (): string[] => [...modelFiles];

    const readModelFile = (fileName: string): string => {
      const normalizedName = fileName.endsWith('.ts') ? fileName : `${fileName}.ts`;
      const targetPath = path.resolve(modelsDir, normalizedName);
      assertPathInside(modelsDir, targetPath);
      return fs.readFileSync(targetPath, 'utf8');
    };

    const readAllModelFiles = (): Record<string, string> => {
      const contents: Record<string, string> = {};
      for (const fileName of modelFiles) {
        contents[fileName] = readModelFile(fileName);
      }
      return contents;
    };

    const assertCompiled = (): void => {
      if (!compilation.succeeded) {
        throw new Error(
          `Generated models failed strict tsc compilation (exit code ${compilation.exitCode}):\n${compilation.output}`,
        );
      }
    };

    const loadModelModule = (fileName: string): Record<string, unknown> => {
      assertCompiled();
      const baseName = fileName.endsWith('.ts')
        ? `${fileName.slice(0, -3)}.js`
        : fileName.endsWith('.js')
          ? fileName
          : `${fileName}.js`;
      const targetPath = path.resolve(compiledModelsDir, baseName);
      assertPathInside(compiledModelsDir, targetPath);
      const req = createRequire(targetPath);
      return req(targetPath) as Record<string, unknown>;
    };

    const loadModels = (): Record<string, unknown> => {
      assertCompiled();
      const barrelPath = resolveCompiledBarrel(compiledModelsDir);
      const req = createRequire(barrelPath);
      return req(barrelPath) as Record<string, unknown>;
    };

    return {
      tempDir,
      generatedDir,
      modelsDir,
      compiledDir,
      compiledModelsDir,
      generation,
      compilation,
      listModelFiles,
      readModelFile,
      readAllModelFiles,
      loadModels,
      loadModelModule,
      cleanup,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}
