const DEFAULT_LARGE_FILE_THRESHOLD = 100 * 1024 * 1024;

function identifyLargeFiles(scanResult, threshold = DEFAULT_LARGE_FILE_THRESHOLD) {
   if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0) {
      const error = new TypeError('largeFileThreshold must be a non-negative finite number');
      error.code = 'ERR_INVALID_LARGE_FILE_THRESHOLD';
      throw error;
   }

   const recommendations = [];
   collectRecommendations(scanResult, threshold, recommendations);
   recommendations.sort((first, second) => {
      if (first.size !== second.size) {
         return first.size > second.size ? -1 : 1;
      }
      if (first.path < second.path) {
         return -1;
      }
      if (first.path > second.path) {
         return 1;
      }
      return 0;
   });

   return recommendations;
}

function collectRecommendations(directory, threshold, recommendations) {
   for (const file of directory.files) {
      if (file.type === 'file' && file.size >= threshold) {
         recommendations.push({
            type: 'large-file',
            path: file.path,
            name: file.name,
            size: file.size,
            reason: `File is at least ${threshold} bytes; review it to determine whether it is still needed.`
         });
      }
   }

   for (const childDirectory of directory.directories) {
      collectRecommendations(childDirectory, threshold, recommendations);
   }
}

module.exports = { identifyLargeFiles, DEFAULT_LARGE_FILE_THRESHOLD };
