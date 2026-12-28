const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('../src/index');

const temporaryDirectories = [];
const cliPath = path.resolve(__dirname, '../src/index.js');

async function createTemporaryDirectory() {
   const directory = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'dyskly-cli-')
   );
   temporaryDirectories.push(directory);
   return directory;
}

async function runCli(args) {
   const originalLog = console.log;
   const originalError = console.error;
   const originalExitCode = process.exitCode;
   const stdout = [];
   const stderr = [];

   console.log = message => stdout.push(message);
   console.error = message => stderr.push(message);
   process.exitCode = 0;

   try {
      await main(args);
      return {
         stdout: stdout.join('\n'),
         stderr: stderr.join('\n'),
         exitCode: process.exitCode
      };
   } finally {
      console.log = originalLog;
      console.error = originalError;
      process.exitCode = originalExitCode;
   }
}

function runCliProcess(args) {
   return spawnSync(process.execPath, [cliPath, ...args], {
      encoding: 'utf8'
   });
}

test.afterEach(async () => {
   await Promise.all(
      temporaryDirectories.splice(0).map(directory =>
         fs.promises.rm(directory, { recursive: true, force: true })
      )
   );
});

test('CLI subprocess displays help and exits successfully', () => {
   const result = runCliProcess(['--help']);

   assert.equal(result.status, 0, result.stderr);
   assert.match(result.stdout, /Usage:\n  dyskly scan \[path\]/);
   assert.equal(result.stderr, '');
});

test('CLI subprocess scans a supplied temporary directory', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'example.txt'), 'example');

   const result = runCliProcess(['scan', directory]);

   assert.equal(result.status, 0, result.stderr);
   assert.match(result.stdout, new RegExp(`Scanned directory: ${directory}`));
   assert.match(result.stdout, /Total logical size: 7 B \(7 bytes\)/);
   assert.match(result.stdout, /Files: 1/);
   assert.match(result.stdout, /Directories: 1/);
   assert.match(result.stdout, /example\.txt/);
   assert.equal(result.stderr, '');
});

test('CLI subprocess reports a missing root directory and exits unsuccessfully', async () => {
   const parent = await createTemporaryDirectory();
   const missingDirectory = path.join(parent, 'missing');

   const result = runCliProcess(['scan', missingDirectory]);

   assert.equal(result.status, 1);
   assert.match(result.stderr, /Scan failed: ENOENT/);
   assert.ok(result.stderr.includes(missingDirectory));
});

test('displays concise usage when run without arguments', async () => {
   const result = await runCli([]);

   assert.match(result.stdout, /Usage:\n  dyskly scan \[path\]/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('supports top-level help', async () => {
   const result = await runCli(['--help']);

   assert.match(result.stdout, /Dyskly - disk analysis and cleanup CLI/);
   assert.equal(result.exitCode, 0);
});

test('supports scan command help', async () => {
   const result = await runCli(['scan', '--help']);

   assert.match(result.stdout, /Usage: dyskly scan \[path\]/);
   assert.match(result.stdout, /current working directory is scanned/);
   assert.equal(result.exitCode, 0);
});

test('scans the current working directory when no path is provided', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'current.txt'), 'cwd');
   const originalDirectory = process.cwd();

   try {
      process.chdir(directory);
      const result = await runCli(['scan']);

      assert.match(result.stdout, new RegExp(`Scanned directory: ${directory}`));
      assert.match(result.stdout, /Files: 1/);
      assert.match(result.stdout, /current\.txt/);
      assert.equal(result.exitCode, 0);
      assert.equal(result.stderr, '');
   } finally {
      process.chdir(originalDirectory);
   }
});

test('scans a supplied path and displays the summary and largest files', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'small.txt'), '123');
   await fs.promises.writeFile(path.join(directory, 'large.txt'), '123456789');

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, new RegExp(`Scanned directory: ${directory}`));
   assert.match(result.stdout, /Total logical size: 12 B \(12 bytes\)/);
   assert.match(result.stdout, /Files: 2/);
   assert.match(result.stdout, /Directories: 1/);
   assert.match(result.stdout, /Skipped objects: 0/);
   assert.match(result.stdout, /Errors: 0/);
   assert.ok(result.stdout.indexOf('large.txt') < result.stdout.indexOf('small.txt'));
   assert.match(result.stdout, new RegExp(`Path: ${path.join(directory, 'large.txt')}`));
   assert.match(result.stdout, /Size: 9 B \(9 bytes\)/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('handles empty directories and directories without regular files', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.mkdir(path.join(directory, 'empty-child'));

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Total logical size: 0 B \(0 bytes\)/);
   assert.match(result.stdout, /Files: 0/);
   assert.match(result.stdout, /Directories: 2/);
   assert.match(result.stdout, /Largest files:\n  None \(no regular files found\)\./);
   assert.equal(result.exitCode, 0);
});

test('reports root scan failures on stderr with a nonzero exit code', async () => {
   const parent = await createTemporaryDirectory();
   const missingDirectory = path.join(parent, 'missing');

   const result = await runCli(['scan', missingDirectory]);

   assert.match(result.stderr, /Scan failed: ENOENT/);
   assert.equal(result.stdout, '');
   assert.equal(result.exitCode, 1);
});

test('warns and reports details when nested scan errors make results incomplete', async () => {
   const directory = await createTemporaryDirectory();
   const nestedPath = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedPath);
   await fs.promises.writeFile(path.join(nestedPath, 'will-disappear.txt'), 'nested');
   await fs.promises.writeFile(path.join(directory, 'sibling.txt'), 'sibling');

   const originalReaddir = fs.promises.readdir;
   fs.promises.readdir = async function (directoryPath, ...args) {
      if (directoryPath === nestedPath) {
         await fs.promises.rm(nestedPath, { recursive: true });
      }
      return originalReaddir.call(this, directoryPath, ...args);
   };

   try {
      const result = await runCli(['scan', directory]);

      assert.match(result.stdout, /Files: 1/);
      assert.match(result.stdout, /Errors: 1/);
      assert.match(result.stdout, /sibling\.txt/);
      assert.match(result.stderr, /Warning: Scan incomplete; results may be incomplete/);
      assert.match(result.stderr, new RegExp(`${nestedPath} \\[ENOENT\\]`));
      assert.equal(result.exitCode, 1);
   } finally {
      fs.promises.readdir = originalReaddir;
   }
});

test('rejects unsupported commands and extra scan arguments', async () => {
   const unknownCommand = await runCli(['analyze']);
   assert.match(unknownCommand.stderr, /Unknown command: analyze/);
   assert.equal(unknownCommand.exitCode, 1);

   const extraArguments = await runCli(['scan', '/tmp', '/var']);
   assert.match(extraArguments.stderr, /accepts only one path/);
   assert.equal(extraArguments.exitCode, 1);
});

test('rejects unsupported scan options', async () => {
   const result = await runCli(['scan', '--unknown']);

   assert.match(result.stderr, /Unsupported scan option: --unknown/);
   assert.equal(result.exitCode, 1);
});

test('does not replace an explicitly empty path with the current directory', async () => {
   const result = await runCli(['scan', '']);

   assert.match(result.stderr, /directoryPath must be a non-empty string/);
   assert.equal(result.exitCode, 1);
});

test('rejects unexpected arguments after help', async () => {
   const result = await runCli(['scan', '--help', 'extra']);

   assert.match(result.stderr, /Unexpected arguments after scan --help/);
   assert.equal(result.exitCode, 1);
});
