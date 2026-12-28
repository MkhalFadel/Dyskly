const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { scanDirectory } = require('../../src/scanner/directoryScanner');
const { scanDuplicateFiles } = require('../../src/scanner/duplicateFileScanner');

const temporaryDirectories = [];

async function createTemporaryDirectory() {
   const directory = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'dyskly-duplicate-scanner-')
   );
   temporaryDirectories.push(directory);
   return directory;
}

async function scanFiles(directory) {
   return scanDuplicateFiles(await scanDirectory(directory));
}

function digest(content) {
   return createHash('sha256').update(content).digest('hex');
}

function errorWithCode(message, code) {
   const error = new Error(message);
   error.code = code;
   return error;
}

function isFileHandlePath(filePath, originalPath) {
   return filePath.startsWith('/proc/self/fd/') &&
      path.basename(filePath) === path.basename(originalPath);
}

function trackHandle(handle, tracker, beforeRead, createStream) {
   return new Proxy(handle, {
      get(target, property) {
         if (property === 'close') {
            return async () => {
               tracker.closed += 1;
               return target.close();
            };
         }
         if (property === 'createReadStream') {
            return options => {
               if (beforeRead) {
                  beforeRead();
               }
               const stream = createStream
                  ? createStream(target, options)
                  : target.createReadStream(options);
               tracker.streams.push(stream);
               return stream;
            };
         }

         const value = Reflect.get(target, property, target);
         return typeof value === 'function' ? value.bind(target) : value;
      }
   });
}

test.afterEach(async () => {
   await Promise.all(
      temporaryDirectories.splice(0).map(directory =>
         fs.promises.rm(directory, { recursive: true, force: true })
      )
   );
});

test('returns empty hashes and errors for an empty directory', async () => {
   const directory = await createTemporaryDirectory();

   assert.deepEqual(await scanFiles(directory), {
      algorithm: 'sha256',
      hashes: [],
      errors: []
   });
});

test('does not open files whose sizes are unique', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'one-byte'), 'a');
   await fs.promises.writeFile(path.join(directory, 'two-bytes'), 'ab');
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;
   const openedPaths = [];

   fs.promises.open = async function (filePath, ...args) {
      openedPaths.push(filePath);
      return originalOpen.call(this, filePath, ...args);
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.deepEqual(result, {
         algorithm: 'sha256',
         hashes: [],
         errors: []
      });
      assert.deepEqual(openedPaths, []);
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('fails safely when proc-fd directory anchoring is unavailable', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'first.txt'), 'same');
   await fs.promises.writeFile(path.join(directory, 'second.txt'), 'same');
   const scanResult = await scanDirectory(directory);
   const originalStat = fs.promises.stat;
   const openedPaths = [];
   const originalOpen = fs.promises.open;

   fs.promises.stat = async function (filePath, ...args) {
      if (String(filePath).startsWith('/proc/self/fd/')) {
         throw errorWithCode('proc-fd unavailable', 'ENOENT');
      }
      return originalStat.call(this, filePath, ...args);
   };
   fs.promises.open = async function (filePath, ...args) {
      openedPaths.push(filePath);
      return originalOpen.call(this, filePath, ...args);
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.deepEqual(result.hashes, []);
      assert.equal(result.errors.length, 2);
      assert.ok(result.errors.every(error =>
         error.code === 'ERR_SAFE_OPEN_UNSUPPORTED' && error.stage === 'hash'
      ));
      assert.equal(openedPaths.some(filePath => path.basename(filePath) === 'first.txt'), false);
      assert.equal(openedPaths.some(filePath => path.basename(filePath) === 'second.txt'), false);
   } finally {
      fs.promises.stat = originalStat;
      fs.promises.open = originalOpen;
   }
});

test('hashes same-size content independently of filenames', async () => {
   const directory = await createTemporaryDirectory();
   const firstPath = path.join(directory, 'first.txt');
   const secondPath = path.join(directory, 'different-name.bin');
   const thirdPath = path.join(directory, 'third.txt');
   await fs.promises.writeFile(firstPath, 'same-data');
   await fs.promises.writeFile(secondPath, 'same-data');
   await fs.promises.writeFile(thirdPath, 'diff-data');

   const result = await scanFiles(directory);
   const hashesByPath = new Map(result.hashes.map(file => [file.path, file.digest]));

   assert.equal(result.errors.length, 0);
   assert.equal(result.hashes.length, 3);
   assert.equal(hashesByPath.get(firstPath), digest('same-data'));
   assert.equal(hashesByPath.get(secondPath), digest('same-data'));
   assert.equal(hashesByPath.get(firstPath), hashesByPath.get(secondPath));
   assert.notEqual(hashesByPath.get(thirdPath), hashesByPath.get(firstPath));
});

test('same filenames with different same-size content get different digests', async () => {
   const directory = await createTemporaryDirectory();
   const firstDirectory = path.join(directory, 'first');
   const secondDirectory = path.join(directory, 'second');
   await fs.promises.mkdir(firstDirectory);
   await fs.promises.mkdir(secondDirectory);
   const firstPath = path.join(firstDirectory, 'same.txt');
   const secondPath = path.join(secondDirectory, 'same.txt');
   await fs.promises.writeFile(firstPath, 'data');
   await fs.promises.writeFile(secondPath, 'else');

   const result = await scanFiles(directory);

   assert.equal(result.hashes.length, 2);
   assert.equal(result.hashes[0].name, result.hashes[1].name);
   assert.notEqual(result.hashes[0].digest, result.hashes[1].digest);
});

test('includes files from nested directories', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   const rootFile = path.join(directory, 'root.txt');
   const nestedFile = path.join(nestedDirectory, 'nested.txt');
   await fs.promises.writeFile(rootFile, 'nested-content');
   await fs.promises.writeFile(nestedFile, 'nested-content');

   const result = await scanFiles(directory);

   assert.equal(result.hashes.length, 2);
   assert.deepEqual(result.hashes.map(file => file.path).sort(), [
      nestedFile,
      rootFile
   ].sort());
   assert.equal(result.hashes[0].digest, result.hashes[1].digest);
});

test('does not include scanner-skipped symbolic links', async t => {
   const directory = await createTemporaryDirectory();
   const targetPath = path.join(directory, 'target.txt');
   const secondPath = path.join(directory, 'second.txt');
   const linkPath = path.join(directory, 'link.txt');
   await fs.promises.writeFile(targetPath, 'same');
   await fs.promises.writeFile(secondPath, 'same');

   try {
      await fs.promises.symlink(targetPath, linkPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   const scanResult = await scanDirectory(directory);
   const result = await scanDuplicateFiles(scanResult);

   assert.deepEqual(scanResult.skipped.map(item => item.path), [linkPath]);
   assert.equal(result.hashes.length, 2);
   assert.equal(result.hashes.some(file => file.path === linkPath), false);
});

test('rejects a path replaced by a symbolic link before opening', async t => {
   const directory = await createTemporaryDirectory();
   const targetPath = path.join(directory, 'target.txt');
   const changedPath = path.join(directory, 'changed.txt');
   const replacementLinkPath = path.join(directory, 'replacement-link');
   await fs.promises.writeFile(targetPath, 'same');
   await fs.promises.writeFile(changedPath, 'same');

   try {
      await fs.promises.symlink(targetPath, replacementLinkPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   const scanResult = await scanDirectory(directory);

   const originalLstat = fs.promises.lstat;
   let replaced = false;
   fs.promises.lstat = async function (filePath, ...args) {
      const metadata = await originalLstat.call(this, filePath, ...args);
      if (isFileHandlePath(filePath, changedPath) && !replaced) {
         replaced = true;
         await fs.promises.unlink(changedPath);
         await fs.promises.rename(replacementLinkPath, changedPath);
      }
      return metadata;
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.equal(result.hashes.length, 1);
      assert.equal(result.hashes[0].path, targetPath);
      assert.equal(result.errors.length, 1);
      assert.equal(result.errors[0].path, changedPath);
      assert.equal(result.errors[0].code, 'ELOOP');
      assert.equal(result.errors[0].stage, 'hash');
      assert.ok(result.errors[0].message.includes(changedPath));
   } finally {
      fs.promises.lstat = originalLstat;
   }
});

test('rejects a scanned parent directory replaced by a symbolic link before hashing', async t => {
   const baseDirectory = await createTemporaryDirectory();
   const scanRoot = path.join(baseDirectory, 'scan-root');
   const nestedPath = path.join(scanRoot, 'subfolder');
   const movedPath = path.join(scanRoot, 'moved-subfolder');
   const outsideDirectory = path.join(baseDirectory, 'outside');
   await fs.promises.mkdir(nestedPath, { recursive: true });
   await fs.promises.mkdir(outsideDirectory);

   const rootFilePath = path.join(scanRoot, 'root-copy.txt');
   const nestedFilePath = path.join(nestedPath, 'file.txt');
   const redirectedFilePath = path.join(outsideDirectory, 'file.txt');
   await fs.promises.writeFile(rootFilePath, 'same-content');
   await fs.promises.writeFile(nestedFilePath, 'same-content');
   await fs.promises.writeFile(redirectedFilePath, 'same-content');
   const scanResult = await scanDirectory(scanRoot);

   try {
      await fs.promises.rename(nestedPath, movedPath);
      await fs.promises.symlink(outsideDirectory, nestedPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   const result = await scanDuplicateFiles(scanResult);

   assert.deepEqual(result.hashes.map(file => file.path), [rootFilePath]);
   assert.equal(result.errors.length, 1);
   assert.equal(result.errors[0].path, nestedFilePath);
   assert.equal(result.errors[0].code, 'ERR_SYMBOLIC_LINK');
   assert.equal(result.errors[0].stage, 'hash');
   assert.ok(result.errors[0].message.includes(nestedPath));
   assert.equal(result.hashes.some(file => file.path === redirectedFilePath), false);
});

test('rejects a parent directory replaced by a symbolic link during hashing', async t => {
   const baseDirectory = await createTemporaryDirectory();
   const scanRoot = path.join(baseDirectory, 'scan-root');
   const nestedPath = path.join(scanRoot, 'subfolder');
   const movedPath = path.join(scanRoot, 'moved-subfolder');
   const outsideDirectory = path.join(baseDirectory, 'outside');
   await fs.promises.mkdir(nestedPath, { recursive: true });
   await fs.promises.mkdir(outsideDirectory);

   const rootFilePath = path.join(scanRoot, 'root-copy.txt');
   const nestedFilePath = path.join(nestedPath, 'file.txt');
   await fs.promises.writeFile(rootFilePath, 'same-content');
   await fs.promises.writeFile(nestedFilePath, 'same-content');
   await fs.promises.writeFile(path.join(outsideDirectory, 'file.txt'), 'same-content');
   const scanResult = await scanDirectory(scanRoot);

   const originalOpen = fs.promises.open;
   let replaced = false;
   fs.promises.open = async function (filePath, ...args) {
      const handle = await originalOpen.call(this, filePath, ...args);
      if (isFileHandlePath(filePath, nestedFilePath) && !replaced) {
         replaced = true;
         await fs.promises.rename(nestedPath, movedPath);
         await fs.promises.symlink(outsideDirectory, nestedPath);
      }
      return handle;
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.deepEqual(result.hashes.map(file => file.path), [rootFilePath]);
      assert.equal(result.errors.length, 1);
      assert.equal(result.errors[0].path, nestedFilePath);
      assert.equal(result.errors[0].code, 'ERR_SYMBOLIC_LINK');
      assert.equal(result.errors[0].stage, 'hash');
      assert.equal(replaced, true);
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('reports per-file open errors and continues hashing other candidates', async () => {
   const directory = await createTemporaryDirectory();
   const deniedPath = path.join(directory, 'denied.txt');
   const missingPath = path.join(directory, 'missing.txt');
   const firstHealthyPath = path.join(directory, 'healthy-one.txt');
   const secondHealthyPath = path.join(directory, 'healthy-two.txt');
   for (const filePath of [deniedPath, missingPath, firstHealthyPath, secondHealthyPath]) {
      await fs.promises.writeFile(filePath, 'same');
   }
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;

   fs.promises.open = async function (filePath, ...args) {
      if (isFileHandlePath(filePath, deniedPath)) {
         throw errorWithCode('Permission denied', 'EACCES');
      }
      if (isFileHandlePath(filePath, missingPath)) {
         await fs.promises.unlink(missingPath);
      }
      return originalOpen.call(this, filePath, ...args);
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.deepEqual(result.hashes.map(file => file.path).sort(), [
         firstHealthyPath,
         secondHealthyPath
      ].sort());
      assert.deepEqual(
         result.errors.map(error => ({ path: error.path, code: error.code, stage: error.stage })),
         [
            { path: deniedPath, code: 'EACCES', stage: 'hash' },
            { path: missingPath, code: 'ENOENT', stage: 'hash' }
         ]
      );
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('excludes a file removed after its handle is opened', async () => {
   const directory = await createTemporaryDirectory();
   const disappearingPath = path.join(directory, 'disappearing.txt');
   const healthyPath = path.join(directory, 'healthy.txt');
   await fs.promises.writeFile(disappearingPath, 'same');
   await fs.promises.writeFile(healthyPath, 'same');
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;

   fs.promises.open = async function (filePath, ...args) {
      const handle = await originalOpen.call(this, filePath, ...args);
      const removeFile = isFileHandlePath(filePath, disappearingPath)
         ? () => fs.unlinkSync(disappearingPath)
         : undefined;
      return trackHandle(handle, { closed: 0, streams: [] }, removeFile);
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.deepEqual(result.hashes.map(file => file.path), [healthyPath]);
      assert.equal(result.errors.length, 1);
      assert.equal(result.errors[0].path, disappearingPath);
      assert.equal(result.errors[0].code, 'ENOENT');
      assert.equal(result.errors[0].stage, 'hash');
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('excludes a file modified during hashing and closes streams and handles', async () => {
   const directory = await createTemporaryDirectory();
   const changedPath = path.join(directory, 'changed.txt');
   const healthyPath = path.join(directory, 'healthy.txt');
   await fs.promises.writeFile(changedPath, 'same');
   await fs.promises.writeFile(healthyPath, 'same');
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;
   const tracker = { closed: 0, streams: [] };

   fs.promises.open = async function (filePath, ...args) {
      const handle = await originalOpen.call(this, filePath, ...args);
      if (!isFileHandlePath(filePath, changedPath) &&
         !isFileHandlePath(filePath, healthyPath)) {
         return handle;
      }
      const changeFile = isFileHandlePath(filePath, changedPath)
         ? () => {
            fs.writeFileSync(changedPath, 'diff');
            fs.utimesSync(changedPath, new Date(), new Date(Date.now() + 2000));
         }
         : undefined;
      return trackHandle(handle, tracker, changeFile);
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.deepEqual(result.hashes.map(file => file.path), [healthyPath]);
      assert.deepEqual(result.errors.map(error => ({
         path: error.path,
         code: error.code,
         stage: error.stage
      })), [{
         path: changedPath,
         code: 'ERR_FILE_CHANGED',
         stage: 'hash'
      }]);
      assert.equal(tracker.closed, 2);
      assert.equal(tracker.streams.length, 2);
      assert.ok(tracker.streams.every(stream => stream.destroyed));
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('closes the stream and handle after a read error, then continues', async () => {
   const directory = await createTemporaryDirectory();
   const failedPath = path.join(directory, 'read-error.txt');
   const healthyPath = path.join(directory, 'healthy.txt');
   await fs.promises.writeFile(failedPath, 'same');
   await fs.promises.writeFile(healthyPath, 'same');
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;
   const tracker = { closed: 0, streams: [] };

   fs.promises.open = async function (filePath, ...args) {
      const handle = await originalOpen.call(this, filePath, ...args);
      if (!isFileHandlePath(filePath, failedPath) &&
         !isFileHandlePath(filePath, healthyPath)) {
         return handle;
      }
      const createStream = isFileHandlePath(filePath, failedPath)
         ? () => {
            const stream = new Readable({ read() {} });
            setImmediate(() => stream.destroy(errorWithCode('Read failed', 'EIO')));
            return stream;
         }
         : undefined;
      return trackHandle(handle, tracker, undefined, createStream);
   };

   try {
      const result = await scanDuplicateFiles(scanResult);

      assert.deepEqual(result.hashes.map(file => file.path), [healthyPath]);
      assert.deepEqual(result.errors.map(error => ({
         path: error.path,
         code: error.code,
         stage: error.stage
      })), [{
         path: failedPath,
         code: 'EIO',
         stage: 'hash'
      }]);
      assert.equal(tracker.closed, 2);
      assert.equal(tracker.streams.length, 2);
      assert.ok(tracker.streams.every(stream => stream.destroyed));
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('does not mutate the input scan result', async () => {
   const directory = await createTemporaryDirectory();
   await fs.promises.writeFile(path.join(directory, 'first.txt'), 'same');
   await fs.promises.writeFile(path.join(directory, 'second.txt'), 'same');
   const scanResult = await scanDirectory(directory);
   const original = structuredClone(scanResult);

   await scanDuplicateFiles(scanResult);

   assert.deepEqual(scanResult, original);
});
