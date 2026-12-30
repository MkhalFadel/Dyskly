const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanDirectory } = require('../../src/scanner/directoryScanner');
const { createCleanupPlan } = require('../../src/cleaner/cleanupPlanner');

const temporaryDirectories = [];

async function createTemporaryDirectory() {
   const directory = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'dyskly-cleanup-planner-')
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

test('creates a plan for one selected file', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);

   const plan = await createCleanupPlan(scanResult, [filePath]);

   assert.equal(plan.version, 1);
   assert.equal(plan.scanRoot.path, directory);
   assert.equal(plan.items.length, 1);
   assert.equal(plan.items[0].path, filePath);
   assert.equal(plan.items[0].name, 'file.txt');
   assert.equal(plan.items[0].size, 7);
   assert.equal(plan.items[0].type, 'file');
   assert.equal(plan.items[0].parentChain.length, 1);
   assert.equal(plan.items[0].parentChain[0].path, directory);
   assert.equal(Object.isFrozen(plan), true);
   assert.equal(Object.isFrozen(plan.items), true);
   assert.equal(Object.isFrozen(plan.items[0]), true);
   assert.equal(Object.isFrozen(plan.items[0].parentChain), true);
});

test('creates deterministic plans for multiple and nested selected files', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   const zetaPath = path.join(directory, 'zeta.txt');
   const nestedPath = path.join(nestedDirectory, 'nested.txt');
   await fs.promises.writeFile(zetaPath, 'z');
   await fs.promises.writeFile(nestedPath, 'nested');
   const scanResult = await scanDirectory(directory);

   const plan = await createCleanupPlan(scanResult, [nestedPath, zetaPath]);

   assert.deepEqual(plan.items.map(item => item.path), [nestedPath, zetaPath]);
   assert.deepEqual(
      plan.items[0].parentChain.map(component => component.path),
      [directory, nestedDirectory]
   );
   assert.equal(plan.items[1].parentChain.length, 1);
});

test('rejects empty selections', async () => {
   const directory = await createTemporaryDirectory();
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, []), {
      code: 'ERR_INVALID_CLEANUP_SELECTION'
   });
});

test('rejects invalid selection input types', async () => {
   const directory = await createTemporaryDirectory();
   const scanResult = await scanDirectory(directory);

   for (const selectedPaths of [null, {}, '', [null], ['']]) {
      await assert.rejects(createCleanupPlan(scanResult, selectedPaths), {
         code: 'ERR_INVALID_CLEANUP_SELECTION'
      });
   }
});

test('rejects relative and non-normalized paths', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, ['file.txt']), {
      code: 'ERR_INVALID_CLEANUP_SELECTION'
   });
   await assert.rejects(createCleanupPlan(scanResult, [
      `${directory}/nested/../file.txt`
   ]), {
      code: 'ERR_INVALID_CLEANUP_SELECTION'
   });
});

test('rejects duplicate selections', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, [filePath, filePath]), {
      code: 'ERR_CLEANUP_DUPLICATE_PATH'
   });
});

test('rejects paths outside the scan root', async () => {
   const directory = await createTemporaryDirectory();
   const outsideDirectory = await createTemporaryDirectory();
   const outsideFile = path.join(outsideDirectory, 'outside.txt');
   await fs.promises.writeFile(outsideFile, 'outside');
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, [outsideFile]), {
      code: 'ERR_CLEANUP_PATH_OUTSIDE_SCAN'
   });
});

test('rejects paths not present in the scan result', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'missing.txt');
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_CLEANUP_PATH_NOT_IN_SCAN'
   });
});

test('rejects directory selections', async () => {
   const directory = await createTemporaryDirectory();
   const childDirectory = path.join(directory, 'child');
   await fs.promises.mkdir(childDirectory);
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, [childDirectory]), {
      code: 'ERR_CLEANUP_DIRECTORY_NOT_ALLOWED'
   });
});

test('rejects the scan root as a directory selection', async () => {
   const directory = await createTemporaryDirectory();
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, [directory]), {
      code: 'ERR_CLEANUP_DIRECTORY_NOT_ALLOWED'
   });
});

test('rejects symbolic links and unsupported entries', async t => {
   const directory = await createTemporaryDirectory();
   const targetPath = path.join(directory, 'target.txt');
   const linkPath = path.join(directory, 'link.txt');
   await fs.promises.writeFile(targetPath, 'target');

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
   await assert.rejects(createCleanupPlan(scanResult, [linkPath]), {
      code: 'ERR_CLEANUP_SYMLINK_NOT_ALLOWED'
   });
});

test('rejects unsupported filesystem objects', async t => {
   const directory = await createTemporaryDirectory();
   const socketPath = path.join(directory, 'socket');
   const server = require('node:net').createServer();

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
      const scanResult = await scanDirectory(directory);
      await assert.rejects(createCleanupPlan(scanResult, [socketPath]), {
         code: 'ERR_CLEANUP_UNSUPPORTED_TYPE'
      });
   } finally {
      await new Promise((resolve, reject) => {
         server.close(error => error ? reject(error) : resolve());
      });
   }
});

test('rejects hard-linked files', async t => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'original.txt');
   const linkPath = path.join(directory, 'hard-link.txt');
   await fs.promises.writeFile(filePath, 'hard link');

   try {
      await fs.promises.link(filePath, linkPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Hard links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   const scanResult = await scanDirectory(directory);
   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_CLEANUP_HARD_LINK_NOT_ALLOWED'
   });
});

test('rejects malformed scan trees and identity metadata', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);

   const malformed = structuredClone(scanResult);
   malformed.files[0].identity.inode = 'not-decimal';

   await assert.rejects(createCleanupPlan(malformed, [filePath]), {
      code: 'ERR_INVALID_SCAN_RESULT'
   });
});

test('rejects files replaced or modified after scanning', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   await fs.promises.writeFile(filePath, 'changed');

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_CLEANUP_PATH_CHANGED'
   });
});

test('rejects parent directories replaced after scanning', async t => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   const movedDirectory = path.join(directory, 'moved');
   const outsideDirectory = await createTemporaryDirectory();
   await fs.promises.mkdir(nestedDirectory);
   const filePath = path.join(nestedDirectory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);

   try {
      await fs.promises.rename(nestedDirectory, movedDirectory);
      await fs.promises.symlink(outsideDirectory, nestedDirectory);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_CLEANUP_PARENT_CHANGED'
   });
});

test('rejects different device IDs', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   scanResult.files[0].identity.deviceId = '999999';

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_CLEANUP_FILESYSTEM_BOUNDARY'
   });
});

test('preserves native filesystem errors', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'removed.txt');
   await fs.promises.writeFile(filePath, 'removed');
   const scanResult = await scanDirectory(directory);
   await fs.promises.rm(directory, { recursive: true, force: true });

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ENOENT'
   });
});

test('does not create a partial plan when one selection fails', async () => {
   const directory = await createTemporaryDirectory();
   const validPath = path.join(directory, 'valid.txt');
   const missingPath = path.join(directory, 'missing.txt');
   await fs.promises.writeFile(validPath, 'valid');
   const scanResult = await scanDirectory(directory);

   await assert.rejects(createCleanupPlan(scanResult, [validPath, missingPath]), {
      code: 'ERR_CLEANUP_PATH_NOT_IN_SCAN'
   });
});

test('contains no BigInt values in the plan', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);

   const plan = await createCleanupPlan(scanResult, [filePath]);

   assert.equal(hasBigInt(plan), false);
});

test('rejects a file whose path is not a direct child of its containing directory', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   scanResult.files[0].path = path.join(directory, 'child', 'file.txt');

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_INVALID_SCAN_RESULT'
   });
});

test('rejects a directory whose path is not a direct child of its parent', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   const scanResult = await scanDirectory(directory);
   scanResult.directories[0].path = path.join(directory, 'other', 'nested');

   await assert.rejects(createCleanupPlan(scanResult, [nestedDirectory]), {
      code: 'ERR_INVALID_SCAN_RESULT'
   });
});

test('rejects a skipped entry whose path is not a direct child of its parent', async () => {
   const directory = await createTemporaryDirectory();
   const targetDirectory = path.join(directory, 'target');
   const linkPath = path.join(directory, 'link');
   await fs.promises.mkdir(targetDirectory);

   try {
      await fs.promises.symlink(targetDirectory, linkPath);
   } catch (error) {
      if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
         t.skip(`Symbolic links are unavailable: ${error.code}`);
         return;
      }
      throw error;
   }

   const scanResult = await scanDirectory(directory);
   scanResult.skipped[0].path = path.join(directory, 'other', 'link');

   await assert.rejects(createCleanupPlan(scanResult, [linkPath]), {
      code: 'ERR_INVALID_SCAN_RESULT'
   });
});

test('rejects entry name and path mismatches', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   scanResult.files[0].name = 'different.txt';

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_INVALID_SCAN_RESULT'
   });
});

test('rejects duplicate paths across directories, files, and skipped entries', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   scanResult.skipped.push({
      path: filePath,
      name: 'file.txt',
      type: 'symlink',
      reason: 'Duplicate test'
   });

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_INVALID_SCAN_RESULT'
   });
});

test('rejects file size and identity.size mismatches', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   scanResult.files[0].identity.size = '999';

   await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
      code: 'ERR_INVALID_SCAN_RESULT'
   });
});

test('closes every opened handle in reverse order when one close fails', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   const filePath = path.join(nestedDirectory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;
   const closeOrder = [];
   let openCount = 0;

   fs.promises.open = async function (filePath, ...args) {
      openCount += 1;
      const handle = await originalOpen.call(this, filePath, ...args);
      const closeIndex = openCount;
      return new Proxy(handle, {
         get(target, property) {
            if (property === 'close') {
               return async () => {
                  closeOrder.push(closeIndex);
                  await target.close();
                  if (closeIndex === 2) {
                     const error = new Error('close failed');
                     error.code = 'ERR_TEST_CLOSE';
                     throw error;
                  }
               };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
         }
      });
   };

   try {
      await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
         code: 'ERR_TEST_CLOSE'
      });
      assert.deepEqual(closeOrder, [2, 1]);
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('preserves the original error when cleanup also fails', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   const filePath = path.join(nestedDirectory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;
   const originalLstat = fs.promises.lstat;
   let openCount = 0;
   let changed = false;

   fs.promises.open = async function (filePath, ...args) {
      openCount += 1;
      const handle = await originalOpen.call(this, filePath, ...args);
      const closeIndex = openCount;
      return new Proxy(handle, {
         get(target, property) {
            if (property === 'close') {
               return async () => {
                  await target.close();
                  if (closeIndex === 2) {
                     const error = new Error('close failed');
                     error.code = 'ERR_TEST_CLOSE';
                     throw error;
                  }
               };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
         }
      });
   };
   fs.promises.lstat = async function (filePath, ...args) {
      if (String(filePath).startsWith('/proc/self/fd/') && !changed) {
         changed = true;
         await fs.promises.writeFile(
            path.join(nestedDirectory, 'file.txt'),
            'changed'
         );
      }
      return originalLstat.call(this, filePath, ...args);
   };

   try {
      await assert.rejects(createCleanupPlan(scanResult, [filePath]), {
         code: 'ERR_CLEANUP_PATH_CHANGED'
      });
   } finally {
      fs.promises.open = originalOpen;
      fs.promises.lstat = originalLstat;
   }
});

test('closes an opened handle when handle.stat() fails', async () => {
   const directory = await createTemporaryDirectory();
   const nestedDirectory = path.join(directory, 'nested');
   await fs.promises.mkdir(nestedDirectory);
   const filePath = path.join(nestedDirectory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   const originalOpen = fs.promises.open;
   const statError = new Error('stat failed');
   statError.code = 'ERR_TEST_STAT';
   let closed = false;

   fs.promises.open = async function (filePath, ...args) {
      const handle = await originalOpen.call(this, filePath, ...args);
      return new Proxy(handle, {
         get(target, property) {
            if (property === 'close') {
               return async () => {
                  closed = true;
                  return target.close();
               };
            }
            if (property === 'stat') {
               return async () => {
                  throw statError;
               };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
         }
      });
   };

   try {
      await assert.rejects(createCleanupPlan(scanResult, [filePath]), error => {
         assert.equal(error, statError);
         return true;
      });
      assert.equal(closed, true);
   } finally {
      fs.promises.open = originalOpen;
   }
});

test('does not modify the filesystem while planning', async () => {
   const directory = await createTemporaryDirectory();
   const filePath = path.join(directory, 'file.txt');
   await fs.promises.writeFile(filePath, 'content');
   const scanResult = await scanDirectory(directory);
   const before = await fs.promises.lstat(filePath);

   await createCleanupPlan(scanResult, [filePath]);
   const after = await fs.promises.lstat(filePath);

   assert.equal(after.ino, before.ino);
   assert.equal(after.size, before.size);
   assert.equal(after.mtimeMs, before.mtimeMs);
});

function hasBigInt(value) {
   if (typeof value === 'bigint') {
      return true;
   }
   if (typeof value !== 'object' || value === null) {
      return false;
   }
   return Object.values(value).some(hasBigInt);
}
