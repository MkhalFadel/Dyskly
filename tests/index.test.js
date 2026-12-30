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
   assert.match(result.stdout, /--duplicates/);
   assert.match(result.stdout, /before or after path/);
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

test('scans the current working directory with duplicate detection enabled', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'first.txt'), 'same');
   await fs.promises.writeFile(path.join(directory, 'second.txt'), 'same');
   const originalDirectory = process.cwd();

   try {
      process.chdir(directory);
      const result = await runCli(['scan', '--duplicates']);

      assert.match(result.stdout, new RegExp(`Scanned directory: ${directory}`));
      assert.match(result.stdout, /Duplicate hashing errors: 0/);
      assert.match(result.stdout, /Duplicate files:/);
      assert.match(result.stdout, /Group 1: 2 matching files/);
      assert.match(result.stdout, /Size: 4 B \(4 bytes\)/);
      assert.match(result.stdout, /Largest Directories:\n  None \(no subdirectories found\)\./);
      assert.match(result.stdout, /Largest files:/);
      assert.match(result.stdout, /File Extensions:\n  1\. \.txt\n     Files: 2\n     Total size: 8 B \(8 bytes\)/);
      assert.match(result.stdout, /Old Files:\n  None \(no old files found\)\./);
      assert.match(result.stdout, /Empty Directories:\n  None \(no empty directories found\)\./);
      assert.ok(result.stdout.includes(path.join(directory, 'first.txt')));
      assert.ok(result.stdout.includes(path.join(directory, 'second.txt')));
      assert.equal(result.exitCode, 0);
      assert.equal(result.stderr, '');
   } finally {
      process.chdir(originalDirectory);
   }
});

test('accepts --duplicates before a supplied path', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'one.txt'), 'dupe');
   await fs.promises.writeFile(path.join(directory, 'two.txt'), 'dupe');

   const result = await runCli(['scan', '--duplicates', directory]);

   assert.match(result.stdout, new RegExp(`Scanned directory: ${directory}`));
   assert.match(result.stdout, /Group 1: 2 matching files/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('accepts --duplicates after a supplied path and reports multiple groups and large files', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'small-one.txt'), 'same');
   await fs.promises.writeFile(path.join(directory, 'small-two.txt'), 'same');
   await fs.promises.writeFile(path.join(directory, 'large-one.txt'), 'content');
   await fs.promises.writeFile(path.join(directory, 'large-two.txt'), 'content');
   const largeFilePath = path.join(directory, 'large-sparse.bin');
   await fs.promises.writeFile(largeFilePath, '');
   await fs.promises.truncate(largeFilePath, 100 * 1024 * 1024);

   const result = await runCli(['scan', directory, '--duplicates']);

   assert.match(result.stdout, /Large files to review:/);
   assert.ok(result.stdout.includes(largeFilePath));
   assert.match(result.stdout, /Duplicate files:/);
   assert.match(result.stdout, /Group 1: 2 matching files/);
   assert.match(result.stdout, /Group 2: 2 matching files/);
   assert.match(result.stdout, /Size: 7 B \(7 bytes\)/);
   assert.match(result.stdout, /Size: 4 B \(4 bytes\)/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('does not open files for duplicate hashing without the flag', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'one.txt'), 'same-size');
   await fs.promises.writeFile(path.join(directory, 'two.txt'), 'same-size');
   const originalOpen = fs.promises.open;
   let openCount = 0;
   fs.promises.open = async function (...args) {
      openCount += 1;
      return originalOpen.apply(this, args);
   };

   try {
      const result = await runCli(['scan', directory]);

      assert.equal(openCount, 0);
      assert.doesNotMatch(result.stdout, /Duplicate hashing errors|Duplicate files:/);
      assert.equal(result.exitCode, 0);
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('displays hashing errors separately from scanner errors', async () => {
   const directory = await createTemporaryDirectory();
   const nestedPath = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedPath);
   await fs.promises.writeFile(path.join(nestedPath, 'will-disappear.txt'), 'gone');
   await fs.promises.writeFile(path.join(directory, 'one.txt'), 'same');
   await fs.promises.writeFile(path.join(directory, 'two.txt'), 'same');
   const originalReaddir = fs.promises.readdir;
   const originalOpen = fs.promises.open;
   fs.promises.readdir = async function (directoryPath, ...args) {
      if (directoryPath === nestedPath) {
         await fs.promises.rm(nestedPath, { recursive: true });
      }
      return originalReaddir.call(this, directoryPath, ...args);
   };
   fs.promises.open = async function (filePath, ...args) {
      if (typeof filePath === 'string' && filePath.endsWith('/one.txt')) {
         const error = new Error('Permission denied');
         error.code = 'EACCES';
         throw error;
      }
      return originalOpen.call(this, filePath, ...args);
   };

   try {
      const result = await runCli(['scan', directory, '--duplicates']);

      assert.match(result.stdout, /Errors: 1/);
      assert.match(result.stdout, /Duplicate hashing errors: 1/);
      assert.match(result.stderr, /Warning: Scan incomplete/);
      assert.match(result.stderr, /Warning: Duplicate detection incomplete/);
      assert.match(result.stderr, /Duplicate hashing errors:/);
      assert.match(result.stderr, new RegExp(`${path.join(directory, 'one.txt')} \\[EACCES\\]`));
      assert.match(result.stderr, new RegExp(`${nestedPath} \\[ENOENT\\]`));
      assert.equal(result.exitCode, 1);
   } finally {
      fs.promises.readdir = originalReaddir;
      fs.promises.open = originalOpen;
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

test('displays one extension group with count and exact and human-readable sizes', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'example.txt'), '123456789');

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /File Extensions:/);
   assert.match(result.stdout, /1\. \.txt\n     Files: 1\n     Total size: 9 B \(9 bytes\)/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('displays multiple extension groups in analyzer sort order', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'large.json'), '123456789');
   await fs.promises.writeFile(path.join(directory, 'small.js'), '12');
   await fs.promises.writeFile(path.join(directory, 'README'), '1234');

   const result = await runCli(['scan', directory]);

   assert.match(
      result.stdout,
      /File Extensions:\n  1\. \.json\n     Files: 1\n     Total size: 9 B \(9 bytes\)\n  2\. No extension\n     Files: 1\n     Total size: 4 B \(4 bytes\)\n  3\. \.js\n     Files: 1\n     Total size: 2 B \(2 bytes\)/
   );
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('displays extensionless files and nested files', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   await fs.promises.writeFile(path.join(directory, 'README'), '1234');
   await fs.promises.writeFile(path.join(nestedDirectory, 'nested.txt'), '123456789');

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /1\. \.txt\n     Files: 1\n     Total size: 9 B \(9 bytes\)/);
   assert.match(result.stdout, /2\. No extension\n     Files: 1\n     Total size: 4 B \(4 bytes\)/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('displays old files with metadata, sizes, and formatted ages', async () => {
   const directory = await createTemporaryDirectory();
   const oldFile = path.join(directory, 'old.txt');
   const oldTime = Date.now() - 90 * 24 * 60 * 60 * 1000;
   await fs.promises.writeFile(oldFile, '123456789');
   await fs.promises.utimes(oldFile, oldTime / 1000, oldTime / 1000);
   const metadata = await fs.promises.lstat(oldFile, { bigint: true });

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Old Files:/);
   assert.match(result.stdout, new RegExp(`1\\. old\\.txt\\n     Path: ${oldFile}`));
   assert.match(result.stdout, /Size: 9 B \(9 bytes\)/);
   assert.match(
      result.stdout,
      new RegExp(`Modified: ${new Date(Number(metadata.mtimeNs) / 1_000_000).toISOString()}`)
   );
   assert.match(result.stdout, /Age: 90(?:\.\d+)? days/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('displays multiple old files in analyzer-provided order with nested paths', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   const olderFile = path.join(directory, 'older.txt');
   const nestedFile = path.join(nestedDirectory, 'nested.txt');
   const now = Date.now();
   await fs.promises.writeFile(olderFile, '123456789');
   await fs.promises.writeFile(nestedFile, '1234');
   await fs.promises.utimes(olderFile, (now - 95.5 * 24 * 60 * 60 * 1000) / 1000,
      (now - 95.5 * 24 * 60 * 60 * 1000) / 1000);
   await fs.promises.utimes(nestedFile, (now - 91.25 * 24 * 60 * 60 * 1000) / 1000,
      (now - 91.25 * 24 * 60 * 60 * 1000) / 1000);

   const result = await runCli(['scan', directory]);

   const oldFilesSection = result.stdout.split('Old Files:\n')[1].split('Empty Directories:\n')[0];
   assert.ok(oldFilesSection.indexOf('older.txt') < oldFilesSection.indexOf('nested.txt'));
   assert.match(oldFilesSection, new RegExp(`Path: ${nestedFile}`));
   assert.match(oldFilesSection, /Age: 91\.25 days/);
   assert.match(oldFilesSection, /Age: 95\.5 days/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('handles an empty fileExtensions result', async () => {
   const directory = await createTemporaryDirectory();

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /File Extensions:\n  None \(no files found\)\./);
   assert.ok(
      result.stdout.indexOf('Largest Directories:') <
      result.stdout.indexOf('File Extensions:')
   );
   assert.ok(
      result.stdout.indexOf('File Extensions:') <
      result.stdout.indexOf('Empty Directories:')
   );
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('handles an empty oldFiles result', async () => {
   const directory = await createTemporaryDirectory();

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Old Files:\n  None \(no old files found\)\./);
   assert.ok(
      result.stdout.indexOf('File Extensions:') <
      result.stdout.indexOf('Old Files:')
   );
   assert.ok(
      result.stdout.indexOf('Old Files:') <
      result.stdout.indexOf('Empty Directories:')
   );
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('displays nested largest directories with names, paths, and sizes', async () => {
   const directory = await createTemporaryDirectory();
   const smallDirectory = path.join(directory, 'small');
   const largeDirectory = path.join(directory, 'large');
   const nestedDirectory = path.join(largeDirectory, 'nested');
   await fs.promises.mkdir(smallDirectory);
   await fs.promises.mkdir(nestedDirectory, { recursive: true });
   await fs.promises.writeFile(path.join(smallDirectory, 'small.txt'), '1234');
   await fs.promises.writeFile(path.join(nestedDirectory, 'nested.txt'), '123456789');

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Largest Directories:/);
   assert.ok(result.stdout.indexOf('large') < result.stdout.indexOf('small'));
   assert.match(result.stdout, new RegExp(`1\\. large\\n     Path: ${largeDirectory}`));
   assert.match(result.stdout, /Size: 9 B \(9 bytes\)/);
   assert.match(result.stdout, new RegExp(`2\\. nested\\n     Path: ${nestedDirectory}`));
   assert.match(result.stdout, new RegExp(`3\\. small\\n     Path: ${smallDirectory}`));
   assert.match(result.stdout, /Size: 4 B \(4 bytes\)/);
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('displays one empty directory with its name and path', async () => {
   const directory = await createTemporaryDirectory();
   const emptyDirectory = path.join(directory, 'empty');
   await fs.promises.mkdir(emptyDirectory);

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Empty Directories:/);
   assert.match(result.stdout, new RegExp(`1\\. empty\\n     Path: ${emptyDirectory}`));
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('displays multiple nested empty directories in deterministic order', async () => {
   const directory = await createTemporaryDirectory();
   const firstEmptyDirectory = path.join(directory, 'alpha');
   const parentDirectory = path.join(directory, 'parent');
   const nestedEmptyDirectory = path.join(parentDirectory, 'nested');
   await fs.promises.mkdir(firstEmptyDirectory);
   await fs.promises.mkdir(nestedEmptyDirectory, { recursive: true });

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Empty Directories:/);
   assert.match(result.stdout, new RegExp(`1\\. alpha\\n     Path: ${firstEmptyDirectory}`));
   assert.match(result.stdout, new RegExp(`2\\. nested\\n     Path: ${nestedEmptyDirectory}`));
   assert.equal(result.exitCode, 0);
   assert.equal(result.stderr, '');
});

test('does not report directories containing files as empty', async () => {
   const directory = await createTemporaryDirectory();
   const populatedDirectory = path.join(directory, 'populated');
   await fs.promises.mkdir(populatedDirectory);
   await fs.promises.writeFile(path.join(populatedDirectory, 'file.txt'), 'content');

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Empty Directories:\n  None \(no empty directories found\)\./);
   const emptyDirectoriesSection = result.stdout.split('Empty Directories:\n')[1];
   assert.doesNotMatch(
      emptyDirectoriesSection,
      new RegExp(`1\\. populated\\n     Path: ${populatedDirectory}`)
   );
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
   assert.match(result.stdout, /Largest Directories:\n  1\. empty-child/);
   assert.equal(result.exitCode, 0);
});

test('handles an empty largestDirectories result', async () => {
   const directory = await createTemporaryDirectory();

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Largest Directories:\n  None \(no subdirectories found\)\./);
   assert.equal(result.exitCode, 0);
});

test('handles an empty emptyDirectories result', async () => {
   const directory = await createTemporaryDirectory();

   const result = await runCli(['scan', directory]);

   assert.match(result.stdout, /Empty Directories:\n  None \(no empty directories found\)\./);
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

test('rejects repeated --duplicates flags', async () => {
   const result = await runCli(['scan', '--duplicates', '--duplicates']);

   assert.match(result.stderr, /--duplicates option may only be specified once/);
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
