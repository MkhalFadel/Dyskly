const fs = require('node:fs');
const path = require('node:path');

const PROC_FD_DIRECTORY = '/proc/self/fd';

async function createCleanupPlan(scanResult, selectedPaths) {
   validateSelectionInput(selectedPaths);
   const scanTree = validateScanResult(scanResult);

   const normalizedSelections = selectedPaths.map(normalizeSelection);
   const uniqueSelections = new Set(normalizedSelections);
   if (uniqueSelections.size !== normalizedSelections.length) {
      throw createError(
         'Duplicate cleanup paths are not allowed',
         'ERR_CLEANUP_DUPLICATE_PATH'
      );
   }

   const rootPath = path.resolve(scanResult.path);
   if (!path.isAbsolute(rootPath)) {
      throw createError(
         'Scan root must be an absolute path',
         'ERR_INVALID_SCAN_RESULT'
      );
   }

   const selections = normalizedSelections
      .sort(comparePaths)
      .map(selectedPath => classifySelection(
         selectedPath,
         rootPath,
         scanTree
      ));

   const planningRootIdentity = await inspectPlanningRoot(
      rootPath,
      scanTree.root.identity
   );
   const items = [];
   for (const selection of selections) {
      items.push(await createPlanItem(
         selection,
         rootPath,
         scanTree,
         planningRootIdentity
      ));
   }

   const plan = {
      version: 1,
      scanRoot: {
         path: rootPath,
         scanIdentity: cloneIdentity(scanTree.root.identity),
         planningIdentity: cloneIdentity(planningRootIdentity)
      },
      items
   };

   deepFreeze(plan);
   return plan;
}

function validateSelectionInput(selectedPaths) {
   if (!Array.isArray(selectedPaths) || selectedPaths.length === 0) {
      throw createError(
         'selectedPaths must be a non-empty array',
         'ERR_INVALID_CLEANUP_SELECTION'
      );
   }
   for (const selectedPath of selectedPaths) {
      if (typeof selectedPath !== 'string' || selectedPath.length === 0) {
         throw createError(
            'Every selected path must be a non-empty string',
            'ERR_INVALID_CLEANUP_SELECTION'
         );
      }
   }
}

function normalizeSelection(selectedPath) {
   if (!path.isAbsolute(selectedPath)) {
      throw createError(
         `Cleanup path must be absolute: ${selectedPath}`,
         'ERR_INVALID_CLEANUP_SELECTION'
      );
   }
   const normalizedPath = path.normalize(selectedPath);
   if (normalizedPath !== selectedPath) {
      throw createError(
         `Cleanup path must be normalized: ${selectedPath}`,
         'ERR_INVALID_CLEANUP_SELECTION'
      );
   }
   return normalizedPath;
}

function validateScanResult(scanResult) {
   const directoryMap = new Map();
   const fileMap = new Map();
   const skippedMap = new Map();
   const allPaths = new Set();

   visitDirectory(
      scanResult,
      'root',
      directoryMap,
      fileMap,
      skippedMap,
      allPaths,
      null,
      true
   );

   return {
      root: directoryMap.get(scanResult.path),
      directories: directoryMap,
      files: fileMap,
      skipped: skippedMap
   };
}

function visitDirectory(
   directory,
   location,
   directoryMap,
   fileMap,
   skippedMap,
   allPaths,
   parentPath,
   isRoot
) {
   if (!isRecord(directory)) {
      throw invalidScanResult(`${location} must be a directory scan object`);
   }
   if (directory.type !== 'directory') {
      throw invalidScanResult(`${location}.type must be "directory"`);
   }
   validateString(directory.path, `${location}.path`);
   validateString(directory.name, `${location}.name`);
   validateSize(directory.size, `${location}.size`);
   if (!path.isAbsolute(directory.path) || path.normalize(directory.path) !== directory.path) {
      throw invalidScanResult(`${location}.path must be absolute and normalized`);
   }
   validateArray(directory.files, `${location}.files`);
   validateArray(directory.directories, `${location}.directories`);
   validateArray(directory.skipped, `${location}.skipped`);
   validateArray(directory.errors, `${location}.errors`);
   validateDirectoryIdentity(directory.identity, `${location}.identity`);

   validateEntryStructure(directory, parentPath, location);
   if (allPaths.has(directory.path)) {
      throw invalidScanResult(`${location}.path duplicates another scan entry`);
   }
   allPaths.add(directory.path);
   directoryMap.set(directory.path, directory);

   for (let index = 0; index < directory.files.length; index += 1) {
      const file = directory.files[index];
      const fileLocation = `${location}.files[${index}]`;
      validateFile(file, fileLocation);
      validateEntryStructure(file, directory.path, fileLocation);
      if (allPaths.has(file.path)) {
         throw invalidScanResult(`${fileLocation}.path duplicates another scan entry`);
      }
      allPaths.add(file.path);
      fileMap.set(file.path, file);
   }

   for (let index = 0; index < directory.skipped.length; index += 1) {
      const skipped = directory.skipped[index];
      const skippedLocation = `${location}.skipped[${index}]`;
      if (!isRecord(skipped)) {
         throw invalidScanResult(`${skippedLocation} must be a skipped-entry object`);
      }
      validateString(skipped.path, `${skippedLocation}.path`);
      validateString(skipped.name, `${skippedLocation}.name`);
      validateString(skipped.type, `${skippedLocation}.type`);
      validateString(skipped.reason, `${skippedLocation}.reason`);
      validateEntryStructure(skipped, directory.path, skippedLocation);
      if (allPaths.has(skipped.path)) {
         throw invalidScanResult(`${skippedLocation}.path duplicates another scan entry`);
      }
      allPaths.add(skipped.path);
      skippedMap.set(skipped.path, skipped);
   }

   for (let index = 0; index < directory.errors.length; index += 1) {
      const error = directory.errors[index];
      const errorLocation = `${location}.errors[${index}]`;
      if (!isRecord(error)) {
         throw invalidScanResult(`${errorLocation} must be an error object`);
      }
      validateString(error.path, `${errorLocation}.path`);
      validateString(error.message, `${errorLocation}.message`);
      if (error.code !== undefined && typeof error.code !== 'string') {
         throw invalidScanResult(`${errorLocation}.code must be a string when provided`);
      }
   }

   for (let index = 0; index < directory.directories.length; index += 1) {
      visitDirectory(
         directory.directories[index],
         `${location}.directories[${index}]`,
         directoryMap,
         fileMap,
         skippedMap,
         allPaths,
         directory.path,
         false
      );
   }
}

function validateFile(file, location) {
   if (!isRecord(file)) {
      throw invalidScanResult(`${location} must be a file metadata object`);
   }
   if (file.type !== 'file') {
      throw invalidScanResult(`${location}.type must be "file"`);
   }
   validateString(file.path, `${location}.path`);
   validateString(file.name, `${location}.name`);
   validateSize(file.size, `${location}.size`);
   validateNumber(file.mtime, `${location}.mtime`);
   validateFileIdentity(file.identity, `${location}.identity`);
   if (String(file.size) !== file.identity.size) {
      throw invalidScanResult(`${location}.identity.size does not match file size`);
   }
}

function validateEntryStructure(entry, parentPath, location) {
   const expectedPath = parentPath === null
      ? entry.path
      : path.join(parentPath, entry.name);
   if (entry.path !== expectedPath) {
      throw invalidScanResult(`${location}.path is not a direct child of its parent`);
   }
   if (entry.name !== path.basename(entry.path)) {
      throw invalidScanResult(`${location}.name does not match path.basename(path)`);
   }
}

function validateDirectoryIdentity(identity, location) {
   if (!isRecord(identity)) {
      throw invalidScanResult(`${location} must be an identity object`);
   }
   for (const field of [
      'deviceId',
      'inode',
      'mode',
      'size',
      'mtimeNs',
      'ctimeNs'
   ]) {
      validateDecimalString(identity[field], `${location}.${field}`);
   }
}

function validateFileIdentity(identity, location) {
   validateDirectoryIdentity(identity, location);
   validateDecimalString(identity.linkCount, `${location}.linkCount`);
}

function classifySelection(selectedPath, rootPath, scanTree) {
   if (!isInsideRoot(selectedPath, rootPath)) {
      throw createError(
         `Cleanup path is outside the scan root: ${selectedPath}`,
         'ERR_CLEANUP_PATH_OUTSIDE_SCAN'
      );
   }

   const directory = scanTree.directories.get(selectedPath);
   if (directory) {
      throw createError(
         `Cleanup directories are not allowed: ${selectedPath}`,
         'ERR_CLEANUP_DIRECTORY_NOT_ALLOWED'
      );
   }

   const skipped = scanTree.skipped.get(selectedPath);
   if (skipped) {
      const code = skipped.type === 'symlink'
         ? 'ERR_CLEANUP_SYMLINK_NOT_ALLOWED'
         : 'ERR_CLEANUP_UNSUPPORTED_TYPE';
      throw createError(
         `Cleanup path is not supported: ${selectedPath}`,
         code
      );
   }

   const file = scanTree.files.get(selectedPath);
   if (!file) {
      throw createError(
         `Cleanup path is not present in the scan result: ${selectedPath}`,
         'ERR_CLEANUP_PATH_NOT_IN_SCAN'
      );
   }
   if (file.identity.linkCount !== '1') {
      throw createError(
         `Hard-linked files are not eligible for cleanup: ${selectedPath}`,
         'ERR_CLEANUP_HARD_LINK_NOT_ALLOWED'
      );
   }

   return { path: selectedPath, file };
}

async function createPlanItem(selection, rootPath, scanTree, planningRootIdentity) {
   const directoryChain = await inspectParentChain(
      rootPath,
      selection.path,
      scanTree,
      planningRootIdentity
   );
   let operationError;
   try {
      const rootPlanningIdentity = directoryChain[0].planningIdentity;
      const filePath = path.join(
         PROC_FD_DIRECTORY,
         String(directoryChain[directoryChain.length - 1].handle.fd),
         path.basename(selection.path)
      );
      const metadata = await fs.promises.lstat(filePath, { bigint: true });

      if (metadata.isSymbolicLink()) {
         throw createError(
            `Cleanup path became a symbolic link: ${selection.path}`,
            'ERR_CLEANUP_SYMLINK_NOT_ALLOWED'
         );
      }
      if (!metadata.isFile()) {
         throw createError(
            `Cleanup path is no longer a regular file: ${selection.path}`,
            'ERR_CLEANUP_UNSUPPORTED_TYPE'
         );
      }

      const planningIdentity = serializeFileIdentity(metadata);
      if (planningIdentity.deviceId !== selection.file.identity.deviceId ||
         planningIdentity.deviceId !== rootPlanningIdentity.deviceId ||
         planningIdentity.deviceId !== scanTree.root.identity.deviceId) {
         throw createError(
            `Cleanup path crosses a filesystem boundary: ${selection.path}`,
            'ERR_CLEANUP_FILESYSTEM_BOUNDARY'
         );
      }
      if (!sameFileIdentity(planningIdentity, selection.file.identity)) {
         throw createError(
            `Cleanup path changed after scanning: ${selection.path}`,
            'ERR_CLEANUP_PATH_CHANGED'
         );
      }
      if (planningIdentity.linkCount !== '1') {
         throw createError(
            `Hard-linked files are not eligible for cleanup: ${selection.path}`,
            'ERR_CLEANUP_HARD_LINK_NOT_ALLOWED'
         );
      }

      return {
         path: selection.path,
         name: selection.file.name,
         size: selection.file.size,
         type: 'file',
         scanIdentity: cloneIdentity(selection.file.identity),
         planningIdentity: cloneIdentity(planningIdentity),
         parentChain: directoryChain.map(component => ({
            path: component.path,
            scanIdentity: cloneIdentity(component.scanIdentity),
            planningIdentity: cloneIdentity(component.planningIdentity)
         }))
      };
   } catch (error) {
      operationError = error;
      throw error;
   } finally {
      try {
      await closeHandles(directoryChain.map(component => component.handle));
      } catch (cleanupError) {
      if (!operationError) {
         throw cleanupError;
      }
      }
   }
}

async function inspectPlanningRoot(rootPath, scanRootIdentity) {
   const metadata = await fs.promises.lstat(rootPath, { bigint: true });
   if (metadata.isSymbolicLink()) {
      throw createError(
         `Scan root became a symbolic link: ${rootPath}`,
         'ERR_CLEANUP_SYMLINK_NOT_ALLOWED'
      );
   }
   if (!metadata.isDirectory()) {
      throw createError(
         `Scan root is no longer a directory: ${rootPath}`,
         'ERR_CLEANUP_PATH_CHANGED'
      );
   }
   const planningIdentity = serializeDirectoryIdentity(metadata);
   if (!sameDirectoryIdentity(planningIdentity, scanRootIdentity)) {
      throw createError(
         `Scan root changed after scanning: ${rootPath}`,
         'ERR_CLEANUP_PARENT_CHANGED'
      );
   }
   return cloneIdentity(planningIdentity);
}

async function inspectParentChain(rootPath, filePath, scanTree, planningRootIdentity) {
   const relativePath = path.relative(rootPath, filePath);
   const components = relativePath.split(path.sep).filter(Boolean);
   const directoryComponents = components.slice(0, -1);
   const chainPaths = [rootPath];
   let currentPath = rootPath;
   for (const component of directoryComponents) {
      currentPath = path.join(currentPath, component);
      chainPaths.push(currentPath);
   }

   const chain = [];
   const handles = [];
   try {
      for (const currentDirectoryPath of chainPaths) {
         const scanIdentity = scanTree.directories.get(currentDirectoryPath).identity;
         const handlePath = chain.length === 0
            ? currentDirectoryPath
            : path.join(PROC_FD_DIRECTORY, String(chain[chain.length - 1].handle.fd));
         const componentPath = chain.length === 0
            ? currentDirectoryPath
            : path.join(handlePath, path.basename(currentDirectoryPath));
         const metadata = await fs.promises.lstat(componentPath, { bigint: true });
         if (metadata.isSymbolicLink()) {
            throw createError(
               `Parent directory became a symbolic link: ${currentDirectoryPath}`,
               'ERR_CLEANUP_SYMLINK_NOT_ALLOWED'
            );
         }
         if (!metadata.isDirectory()) {
            throw createError(
               `Parent path is no longer a directory: ${currentDirectoryPath}`,
               'ERR_CLEANUP_PARENT_CHANGED'
            );
         }

         const planningIdentity = serializeDirectoryIdentity(metadata);
         if (planningIdentity.deviceId !== scanTree.root.identity.deviceId) {
            throw createError(
               `Cleanup path crosses a filesystem boundary: ${currentDirectoryPath}`,
               'ERR_CLEANUP_FILESYSTEM_BOUNDARY'
            );
         }
         if (!sameDirectoryIdentity(planningIdentity, scanIdentity)) {
            throw createError(
               `Parent directory changed after scanning: ${currentDirectoryPath}`,
               'ERR_CLEANUP_PARENT_CHANGED'
            );
         }
         if (chain.length === 0 &&
            !sameDirectoryIdentity(planningIdentity, planningRootIdentity)) {
            throw createError(
               `Scan root changed after planning began: ${currentDirectoryPath}`,
               'ERR_CLEANUP_PARENT_CHANGED'
            );
         }

         const handle = await fs.promises.open(componentPath, getDirectoryFlags());
         handles.push(handle);
         const openedMetadata = await handle.stat({ bigint: true });
         if (!sameDirectoryIdentity(
            serializeDirectoryIdentity(openedMetadata),
            planningIdentity
         )) {
            throw createError(
               `Parent directory changed while opening: ${currentDirectoryPath}`,
               'ERR_CLEANUP_PARENT_CHANGED'
            );
         }
         chain.push({
            path: currentDirectoryPath,
            scanIdentity: cloneIdentity(scanIdentity),
            planningIdentity: cloneIdentity(planningIdentity),
            handle
         });
      }
      return chain;
   } catch (error) {
      await closeHandles(handles, error);
      throw error;
   }
}

function serializeFileIdentity(metadata) {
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

function serializeDirectoryIdentity(metadata) {
   return {
      deviceId: metadata.dev.toString(),
      inode: metadata.ino.toString(),
      mode: metadata.mode.toString(),
      size: metadata.size.toString(),
      mtimeNs: metadata.mtimeNs.toString(),
      ctimeNs: metadata.ctimeNs.toString()
   };
}

function sameFileIdentity(first, second) {
   return first.deviceId === second.deviceId &&
      first.inode === second.inode &&
      first.mode === second.mode &&
      first.size === second.size &&
      first.linkCount === second.linkCount &&
      first.mtimeNs === second.mtimeNs &&
      first.ctimeNs === second.ctimeNs;
}

function sameDirectoryIdentity(first, second) {
   return first.deviceId === second.deviceId &&
      first.inode === second.inode &&
      first.mode === second.mode &&
      first.size === second.size &&
      first.mtimeNs === second.mtimeNs &&
      first.ctimeNs === second.ctimeNs;
}

function getDirectoryFlags() {
   if (typeof fs.constants.O_DIRECTORY !== 'number' ||
      typeof fs.constants.O_NOFOLLOW !== 'number') {
      throw createError(
         'Safe directory traversal is unavailable',
         'ERR_CLEANUP_SAFE_TRAVERSAL_UNAVAILABLE'
      );
   }
   return fs.constants.O_RDONLY |
      fs.constants.O_DIRECTORY |
      fs.constants.O_NOFOLLOW;
}

async function closeHandles(handles, primaryError) {
   let cleanupError;
   for (let index = handles.length - 1; index >= 0; index -= 1) {
      try {
         await handles[index].close();
      } catch (error) {
         cleanupError ||= error;
      }
   }
   if (primaryError) {
      throw primaryError;
   }
   if (cleanupError) {
      throw cleanupError;
   }
}

function isInsideRoot(selectedPath, rootPath) {
   const relativePath = path.relative(rootPath, selectedPath);
   return relativePath !== '..' &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativePath);
}

function comparePaths(first, second) {
   return first < second ? -1 : first > second ? 1 : 0;
}

function cloneIdentity(identity) {
   return { ...identity };
}

function deepFreeze(value) {
   if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      for (const nestedValue of Object.values(value)) {
         deepFreeze(nestedValue);
      }
      Object.freeze(value);
   }
   return value;
}

function validateDecimalString(value, location) {
   if (typeof value !== 'string' || !/^\d+$/.test(value)) {
      throw invalidScanResult(`${location} must be a decimal string`);
   }
}

function validateNumber(value, location) {
   if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw invalidScanResult(`${location} must be a finite, non-negative number`);
   }
}

function validateSize(value, location) {
   validateNumber(value, location);
}

function validateString(value, location) {
   if (typeof value !== 'string' || value.length === 0) {
      throw invalidScanResult(`${location} must be a non-empty string`);
   }
}

function validateArray(value, location) {
   if (!Array.isArray(value)) {
      throw invalidScanResult(`${location} must be an array`);
   }
}

function isRecord(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createError(message, code) {
   const error = new Error(message);
   error.code = code;
   return error;
}

function invalidScanResult(message) {
   return createError(`Invalid directory scan result: ${message}`, 'ERR_INVALID_SCAN_RESULT');
}

module.exports = { createCleanupPlan };
