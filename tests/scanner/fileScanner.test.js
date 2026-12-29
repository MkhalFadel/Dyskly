const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { scanFile } = require('../../src/scanner/fileScanner');

const temporaryDirectories = [];

async function createTemporaryDirectory() {
   const directory = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'dyskly-file-scanner-')
   );
   temporaryDirectories.push(directory);
   return directory;
}

test.afterEach(async () => {
   await Promise.all(
      temporaryDirectories.splice(0).map(directory =>
         fs.promises.rm(directory, { recursive: true, force: true })
      )
   );
});

test('scans a regular file and returns its metadata', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'example.txt');
   await fs.promises.writeFile(filePath, 'hello, world');
   const metadata = await fs.promises.lstat(filePath);
   const result = await scanFile(filePath);

   assert.equal(typeof result.mtime, 'number');
   assert.equal(result.mtime, metadata.mtimeMs);
   assert.deepEqual(result, {
      path: filePath,
      name: 'example.txt',
      size: 12,
      type: 'file',
      mtime: metadata.mtimeMs
   });
});

test('resolves relative file paths to absolute paths', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'relative.txt');
   const relativePath = path.relative(process.cwd(), filePath);
   await fs.promises.writeFile(filePath, 'relative');

   const metadata = await scanFile(relativePath);

   assert.equal(metadata.path, path.resolve(relativePath));
   assert.equal(path.isAbsolute(metadata.path), true);
});

test('preserves filesystem errors for missing paths', async () => {
   const directory = await createTemporaryDirectory();
   const missingPath = path.join(directory, 'missing.txt');

   await assert.rejects(scanFile(missingPath), error => error.code === 'ENOENT');
});

test('rejects directories with a distinct error code', async () => {
   const directory = await createTemporaryDirectory();

   await assert.rejects(scanFile(directory), {
      code: 'ERR_IS_DIRECTORY',
      message: `Cannot scan directory as a file: ${directory}`
   });
});

test('rejects unsupported filesystem objects', async () => {
   const directory = await createTemporaryDirectory();
   const socketPath = path.join(directory, 'socket');
   const server = net.createServer();

   await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
   });

   try {
      await assert.rejects(scanFile(socketPath), {
         code: 'ERR_UNSUPPORTED_FILE_TYPE',
         message: `Unsupported filesystem object: ${socketPath}`
      });
   } finally {
      await new Promise((resolve, reject) => {
         server.close(error => error ? reject(error) : resolve());
      });
   }
});

test('rejects symbolic links without following them', async t => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'target.txt');
   const linkPath = path.join(directory, 'link.txt');
   await fs.promises.writeFile(filePath, 'target');

   try {
      await fs.promises.symlink(filePath, linkPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   await assert.rejects(scanFile(linkPath), {
      code: 'ERR_SYMBOLIC_LINK',
      message: `Cannot scan symbolic link: ${linkPath}`
   });
});

test('rejects invalid inputs with a clear error code', async () => {
   for (const filePath of ['', null, undefined, 42]) {
      await assert.rejects(scanFile(filePath), {
         code: 'ERR_INVALID_FILE_PATH',
         message: 'filePath must be a non-empty string'
      });
   }
});
