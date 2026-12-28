# Dyskly

Dyskly is an intelligent disk analysis and cleanup CLI for Linux. Its goal is
to help users understand what is consuming disk space and identify files and
directories that may be suitable for cleanup.

**Status: Under development.** Dyskly is not yet a complete disk analysis or
cleanup tool.

## Current functionality

The codebase implements metadata scanning for individual files and recursive
directory trees, plus a read-only analyzer that summarizes logical disk usage,
counts scanned entries, reports the five largest files, and recommends review
of files at least 100 MiB in size. These recommendations are informational and
do not indicate that a file is safe to delete. The CLI supports
`dyskly scan [path]`; when omitted, it scans the current working directory.
Use `dyskly --help` or `dyskly scan --help` for usage. Cleanup recommendations
based on other criteria and cleanup operations are not implemented.

## Project

GitHub repository: [MkhalFadel/Dyskly](https://github.com/MkhalFadel/Dyskly)

## License

Dyskly is licensed under the [MIT License](./LICENSE).
