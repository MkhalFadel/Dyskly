const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { scanDirectory } = require('../../src/scanner/directoryScanner');

const temporaryDirectories = [];

async function createTemporaryDirectory() {
   const directory = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'dyskly-directory-scanner-')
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

test('scans an empty directory with zero size', async () => {
   const directory = await createTemporaryDirectory();
   const metadata = await fs.promises.lstat(directory, { bigint: true });

   assert.deepEqual(await scanDirectory(directory), {
      path: directory,
      name: path.basename(directory),
      size: 0,
      type: 'directory',
      identity: createDirectoryIdentity(metadata),
      files: [],
      directories: [],
      skipped: [],
      errors: []
   });
});

test('scans regular files and calculates their total logical size', async () => {
   const directory = await createTemporaryDirectory();
   const firstFile = path.join(directory, 'first.txt');
   const secondFile = path.join(directory, 'second.bin');
   await fs.promises.writeFile(firstFile, 'hello');
   await fs.promises.writeFile(secondFile, Buffer.from([1, 2, 3]));
   const firstMetadata = await fs.promises.lstat(firstFile, { bigint: true });
   const secondMetadata = await fs.promises.lstat(secondFile, { bigint: true });

   const result = await scanDirectory(directory);

   assert.equal(result.path, directory);
   assert.equal(result.name, path.basename(directory));
   assert.equal(result.size, 8);
   assert.equal(result.type, 'directory');
   assert.deepEqual(result.files.sort((first, second) =>
      first.name.localeCompare(second.name)
   ), [
      {
         path: firstFile,
         name: 'first.txt',
         size: 5,
         type: 'file',
         mtime: Number(firstMetadata.mtimeNs) / 1_000_000,
         identity: createFileIdentity(firstMetadata)
      },
      {
         path: secondFile,
         name: 'second.bin',
         size: 3,
         type: 'file',
         mtime: Number(secondMetadata.mtimeNs) / 1_000_000,
         identity: createFileIdentity(secondMetadata)
      }
   ]);
});

test('recursively scans nested directories and aggregates sizes', async () => {
   const directory = await createTemporaryDirectory();
   const childPath = path.join(directory, 'child');
   const grandchildPath = path.join(childPath, 'grandchild');
   await fs.promises.mkdir(grandchildPath, { recursive: true });
   await fs.promises.writeFile(path.join(directory, 'root.txt'), 'abc');
   await fs.promises.writeFile(path.join(childPath, 'child.txt'), 'de');
   await fs.promises.writeFile(path.join(grandchildPath, 'nested.txt'), 'fghi');
   const childMetadata = await fs.promises.lstat(childPath, { bigint: true });
   const grandchildMetadata = await fs.promises.lstat(grandchildPath, { bigint: true });
   const nestedMetadata = await fs.promises.lstat(
      path.join(grandchildPath, 'nested.txt'),
      { bigint: true }
   );

   const result = await scanDirectory(directory);
   const child = result.directories[0];
   const grandchild = child.directories[0];

   assert.equal(result.size, 9);
   assert.equal(child.path, childPath);
   assert.equal(child.name, 'child');
   assert.equal(child.size, 6);
   assert.deepEqual(child.identity, createDirectoryIdentity(childMetadata));
   assert.equal(grandchild.path, grandchildPath);
   assert.equal(grandchild.name, 'grandchild');
   assert.equal(grandchild.size, 4);
   assert.deepEqual(grandchild.identity, createDirectoryIdentity(grandchildMetadata));
   assert.deepEqual(grandchild.files, [{
      path: path.join(grandchildPath, 'nested.txt'),
      name: 'nested.txt',
      size: 4,
      type: 'file',
      mtime: Number(nestedMetadata.mtimeNs) / 1_000_000,
      identity: createFileIdentity(nestedMetadata)
   }]);
});

test('includes root identity metadata and no BigInt values', async () => {
   const directory = await createTemporaryDirectory();
   const metadata = await fs.promises.lstat(directory, { bigint: true });

   const result = await scanDirectory(directory);

   assert.deepEqual(result.identity, createDirectoryIdentity(metadata));
   assert.equal(Object.values(result.identity).every(value => typeof value === 'string'), true);
   assert.equal(hasBigInt(result), false);
});

test('resolves relative directory paths to absolute paths', async () => {
   const directory = await createTemporaryDirectory();
   const relativePath = path.relative(process.cwd(), directory);

   const result = await scanDirectory(relativePath);

   assert.equal(result.path, path.resolve(relativePath));
   assert.equal(path.isAbsolute(result.path), true);
});

test('rejects invalid inputs with a clear error code', async () => {
   for (const directoryPath of ['', null, undefined, 42]) {
      await assert.rejects(scanDirectory(directoryPath), {
         code: 'ERR_INVALID_DIRECTORY_PATH',
         message: 'directoryPath must be a non-empty string'
      });
   }
});

test('rejects a regular file as the root directory', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'file');

   await assert.rejects(scanDirectory(filePath), {
      code: 'ERR_NOT_DIRECTORY',
      message: `Path is not a directory: ${filePath}`
   });
});

test('rejects a symbolic link as the root directory', async t => {
   const directory = await createTemporaryDirectory();
   const targetPath = path.join(directory, 'target');
   const linkPath = path.join(directory, 'link');
   await fs.promises.mkdir(targetPath);

   try {
      await fs.promises.symlink(targetPath, linkPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   await assert.rejects(scanDirectory(linkPath), {
      code: 'ERR_SYMBOLIC_LINK',
      message: `Cannot scan symbolic link as a directory: ${linkPath}`
   });
});

test('skips symbolic links inside directories without following them', async t => {
   const directory = await createTemporaryDirectory();
   const targetDirectory = path.join(directory, 'target');
   const linkPath = path.join(directory, 'link');
   await fs.promises.mkdir(targetDirectory);
   await fs.promises.writeFile(path.join(targetDirectory, 'hidden.txt'), 'hidden');

   try {
      await fs.promises.symlink(targetDirectory, linkPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   const result = await scanDirectory(directory);

   assert.equal(result.size, 6);
   assert.deepEqual(result.skipped, [{
      path: linkPath,
      name: 'link',
      type: 'symlink',
      reason: 'Symbolic links are not followed'
   }]);
   assert.equal(result.directories.length, 1);
});

test('skips unsupported filesystem objects', async t => {
   const directory = await createTemporaryDirectory();
   const socketPath = path.join(directory, 'socket');
   const server = net.createServer();

   try {
      await new Promise((resolve, reject) => {
         server.once('error', reject);
         server.listen(socketPath, resolve);
      });
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Unix sockets are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   try {
      const result = await scanDirectory(directory);
      assert.deepEqual(result.skipped, [{
         path: socketPath,
         name: 'socket',
         type: 'socket',
         reason: 'Unsupported filesystem object (socket)'
      }]);
   } finally {
      await new Promise((resolve, reject) => {
         server.close(error => error ? reject(error) : resolve());
      });
   }
});

test('preserves ENOENT for a missing root directory', async () => {
   const directory = await createTemporaryDirectory();
   const missingPath = path.join(directory, 'missing');

   await assert.rejects(scanDirectory(missingPath), error => error.code === 'ENOENT');
});

test('records a file that disappears after the initial lstat and scans its sibling', async () => {
   const directory = await createTemporaryDirectory();
   const disappearingPath = path.join(directory, 'disappearing.txt');
   const siblingPath = path.join(directory, 'sibling.txt');
   await fs.promises.writeFile(disappearingPath, 'will disappear');
   await fs.promises.writeFile(siblingPath, 'sibling');
   const siblingMetadata = await fs.promises.lstat(siblingPath, { bigint: true });

   const originalLstat = fs.promises.lstat;
   fs.promises.lstat = async function (filePath, ...args) {
      const metadata = await originalLstat.call(this, filePath, ...args);
      if (filePath === disappearingPath) {
         await fs.promises.unlink(disappearingPath);
      }
      return metadata;
   };

   try {
      const result = await scanDirectory(directory);

      assert.deepEqual(result.files, [{
         path: siblingPath,
         name: 'sibling.txt',
         size: 7,
         type: 'file',
         mtime: Number(siblingMetadata.mtimeNs) / 1_000_000,
         identity: createFileIdentity(siblingMetadata)
      }]);
      assert.equal(result.errors.length, 1);
      assert.equal(result.errors[0].path, disappearingPath);
      assert.equal(result.errors[0].code, 'ENOENT');
      assert.equal(result.size, 7);
   } finally {
      fs.promises.lstat = originalLstat;
   }
});

test('records nested read errors and continues scanning siblings', async () => {
   const directory = await createTemporaryDirectory();
   const inaccessiblePath = path.join(directory, 'nested');
   const siblingFilePath = path.join(directory, 'sibling.txt');
   await fs.promises.mkdir(inaccessiblePath);
   await fs.promises.writeFile(path.join(inaccessiblePath, 'nested.txt'), 'nested');
   await fs.promises.writeFile(siblingFilePath, 'sibling');
   const siblingMetadata = await fs.promises.lstat(siblingFilePath, { bigint: true });

   const originalReaddir = fs.promises.readdir;
   fs.promises.readdir = async function (directoryPath, ...args) {
      if (directoryPath === inaccessiblePath) {
         await fs.promises.rm(inaccessiblePath, { recursive: true });
      }
      return originalReaddir.call(this, directoryPath, ...args);
   };

   try {
      const result = await scanDirectory(directory);
      const nested = result.directories.find(item => item.path === inaccessiblePath);

      assert.equal(result.size, 7);
      assert.deepEqual(result.files, [{
         path: siblingFilePath,
         name: 'sibling.txt',
         size: 7,
         type: 'file',
         mtime: Number(siblingMetadata.mtimeNs) / 1_000_000,
         identity: createFileIdentity(siblingMetadata)
      }]);
      assert.equal(nested.size, 0);
      assert.equal(nested.errors.length, 1);
      assert.equal(nested.errors[0].path, inaccessiblePath);
      assert.equal(nested.errors[0].code, 'ENOENT');
      assert.match(nested.errors[0].message, /ENOENT/);
      assert.ok(nested.errors[0].message.includes(inaccessiblePath));
   } finally {
      fs.promises.readdir = originalReaddir;
   }
});

function createFileIdentity(metadata) {
   return {
      deviceId: metadata.dev.toString(),
      inode: metadata.ino.toString(),
      mode: metadata.mode.toString(),
      size: metadata.size.toString(),
      linkCount: metadata.nlink.toString(),
      mtimeNs: metadata.mtimeNs.toString(),
      ctimeNs: metadata.ctimeNs.toString()
   };
}

function createDirectoryIdentity(metadata) {
   return {
      deviceId: metadata.dev.toString(),
      inode: metadata.ino.toString(),
      mode: metadata.mode.toString(),
      size: metadata.size.toString(),
      mtimeNs: metadata.mtimeNs.toString(),
      ctimeNs: metadata.ctimeNs.toString()
   };
}

function hasBigInt(value) {
   if (typeof value === 'bigint') {
      return true;
   }
   if (typeof value !== 'object' || value === null) {
      return false;
   }
   return Object.values(value).some(hasBigInt);
}
