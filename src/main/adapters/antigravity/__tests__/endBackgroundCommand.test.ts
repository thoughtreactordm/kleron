import { describe, it, expect } from 'vitest'
import {
  findCommandRoots,
  parseWindowsProcesses,
  parsePsProcesses,
  endBackgroundCommand,
  type ProcessRow,
  type EndCommandDeps
} from '../endBackgroundCommand'

describe('findCommandRoots', () => {
  it('returns the topmost matching shell process and drops matching descendants and serverPid', () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'antigravity-server' },
      {
        pid: 200,
        ppid: 100,
        startedAtMs: 2000,
        commandLine: 'pwsh -Command ping -n 60 127.0.0.1'
      },
      { pid: 300, ppid: 200, startedAtMs: 2100, commandLine: 'ping -n 60 127.0.0.1' }
    ]
    const roots = findCommandRoots(rows, 100, 'ping -n 60 127.0.0.1', 2000)
    expect(roots).toEqual([200])
  })

  it('ignores a matching process that is not under serverPid', () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'antigravity-server' },
      { pid: 200, ppid: 100, startedAtMs: 2000, commandLine: 'pwsh -Command echo hello' },
      { pid: 500, ppid: 1, startedAtMs: 2000, commandLine: 'ping -n 60 127.0.0.1' }
    ]
    const roots = findCommandRoots(rows, 100, 'ping -n 60 127.0.0.1', 2000)
    expect(roots).toEqual([])
  })

  it('ignores processes started more than 5 minutes before startedAtMs and keeps unknown start times', () => {
    // The task is only registered once the command goes async, which can be
    // well after the process started, so 10 seconds early still matches.
    const startedAtMs = 1_000_000
    const rows: ProcessRow[] = [
      { pid: 200, ppid: 100, startedAtMs: startedAtMs - 400_000, commandLine: 'node worker.js' },
      { pid: 201, ppid: 100, startedAtMs: null, commandLine: 'node worker.js' },
      { pid: 202, ppid: 100, startedAtMs: startedAtMs - 10_000, commandLine: 'node worker.js' }
    ]
    const roots = findCommandRoots(rows, 100, 'node worker.js', startedAtMs)
    expect(roots).toEqual([201, 202])
  })

  it('matches command line with quotes and whitespace differences', () => {
    const rows: ProcessRow[] = [
      {
        pid: 200,
        ppid: 100,
        startedAtMs: 1000,
        commandLine: 'powershell -File  C:\\a b\\run.ps1'
      }
    ]
    const roots = findCommandRoots(rows, 100, '"C:\\a b\\run.ps1"', 1000)
    expect(roots).toEqual([200])
  })

  it('matches a process whose quoted executable path contains spaces', () => {
    const rows: ProcessRow[] = [
      {
        pid: 200,
        ppid: 100,
        startedAtMs: 1000,
        commandLine: '"C:\\Program Files\\nodejs\\node.exe" server.js'
      }
    ]
    expect(findCommandRoots(rows, 100, 'node server.js', 1000)).toEqual([200])
  })

  it('matches Windows-shaped wrapper and child processes, returning topmost wrapper', () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'antigravity-server' },
      {
        pid: 200,
        ppid: 100,
        startedAtMs: 2000,
        commandLine: 'powershell.exe -NoProfile -Command "ping -n 40 127.0.0.1"'
      },
      {
        pid: 300,
        ppid: 200,
        startedAtMs: 2050,
        commandLine: '"C:\\Windows\\system32\\PING.EXE" -n 40 127.0.0.1'
      }
    ]
    const roots = findCommandRoots(rows, 100, 'ping -n 40 127.0.0.1', 2000)
    expect(roots).toEqual([200])
  })

  it('matches Windows-shaped child row directly under server when no wrapper exists', () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'antigravity-server' },
      {
        pid: 300,
        ppid: 100,
        startedAtMs: 2000,
        commandLine: '"C:\\Windows\\system32\\PING.EXE" -n 40 127.0.0.1'
      }
    ]
    const roots = findCommandRoots(rows, 100, 'ping -n 40 127.0.0.1', 2000)
    expect(roots).toEqual([300])
  })

  it('matches an orphaned child whose parent process is missing when started within window', () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'antigravity-server' },
      {
        pid: 300,
        ppid: 999,
        startedAtMs: 2000,
        commandLine: '"C:\\Windows\\system32\\PING.EXE" -n 40 127.0.0.1'
      }
    ]
    const roots = findCommandRoots(rows, 100, 'ping -n 40 127.0.0.1', 2000)
    expect(roots).toEqual([300])
  })

  it('ignores an orphaned child started outside the 5-minute window', () => {
    const startedAtMs = 1_000_000
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'antigravity-server' },
      {
        pid: 300,
        ppid: 999,
        startedAtMs: startedAtMs - 400_000,
        commandLine: '"C:\\Windows\\system32\\PING.EXE" -n 40 127.0.0.1'
      }
    ]
    const roots = findCommandRoots(rows, 100, 'ping -n 40 127.0.0.1', startedAtMs)
    expect(roots).toEqual([])
  })

  it('ignores a matching process under a different live root', () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'antigravity-server' },
      { pid: 1, ppid: 0, startedAtMs: 500, commandLine: 'wininit.exe' },
      {
        pid: 500,
        ppid: 1,
        startedAtMs: 2000,
        commandLine: '"C:\\Windows\\system32\\PING.EXE" -n 40 127.0.0.1'
      }
    ]
    const roots = findCommandRoots(rows, 100, 'ping -n 40 127.0.0.1', 2000)
    expect(roots).toEqual([])
  })

  it('matches POSIX-shaped sleep row under sh wrapper, returning sh row only', () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'server' },
      { pid: 200, ppid: 100, startedAtMs: 2000, commandLine: 'sh -c "sleep 60"' },
      { pid: 300, ppid: 200, startedAtMs: 2050, commandLine: '/usr/bin/sleep 60' }
    ]
    const roots = findCommandRoots(rows, 100, 'sleep 60', 2000)
    expect(roots).toEqual([200])
  })
})

describe('parseWindowsProcesses', () => {
  it('handles a single JSON object', () => {
    const json = JSON.stringify({
      ProcessId: 123,
      ParentProcessId: 456,
      CommandLine: 'node app.js',
      Start: 1710000000000
    })
    expect(parseWindowsProcesses(json)).toEqual([
      {
        pid: 123,
        ppid: 456,
        commandLine: 'node app.js',
        startedAtMs: 1710000000000
      }
    ])
  })

  it('handles a JSON array of process objects', () => {
    const json = JSON.stringify([
      { ProcessId: 10, ParentProcessId: 1, CommandLine: 'cmd.exe', Start: 1000 },
      { ProcessId: 20, ParentProcessId: 10, CommandLine: 'ping.exe', Start: 2000 }
    ])
    expect(parseWindowsProcesses(json)).toEqual([
      { pid: 10, ppid: 1, commandLine: 'cmd.exe', startedAtMs: 1000 },
      { pid: 20, ppid: 10, commandLine: 'ping.exe', startedAtMs: 2000 }
    ])
  })

  it('handles null CommandLine and null Start values', () => {
    const json = JSON.stringify({
      ProcessId: 999,
      ParentProcessId: 1,
      CommandLine: null,
      Start: null
    })
    expect(parseWindowsProcesses(json)).toEqual([
      {
        pid: 999,
        ppid: 1,
        commandLine: '',
        startedAtMs: null
      }
    ])
  })

  it('returns empty array on malformed JSON or rows without numeric ProcessId', () => {
    expect(parseWindowsProcesses('malformed-json{')).toEqual([])
    expect(parseWindowsProcesses('')).toEqual([])
    const invalidRows = JSON.stringify([
      { ProcessId: null, CommandLine: 'orphaned' },
      { ProcessId: 'not-a-number', CommandLine: 'invalid' }
    ])
    expect(parseWindowsProcesses(invalidRows)).toEqual([])
  })
})

describe('parsePsProcesses', () => {
  it('parses mm:ss, hh:mm:ss, and dd-hh:mm:ss and skips header-like lines', () => {
    const nowMs = 1_000_000_000
    const text = [
      '  PID  PPID     ELAPSED ARGS',
      '  101     1       05:12 proc1 --flag',
      '  102     1     1:02:03 proc2',
      '  103     1  2-03:04:05 proc3 arg1 arg2'
    ].join('\n')

    const rows = parsePsProcesses(text, nowMs)
    expect(rows).toEqual([
      {
        pid: 101,
        ppid: 1,
        startedAtMs: nowMs - (5 * 60 + 12) * 1000,
        commandLine: 'proc1 --flag'
      },
      {
        pid: 102,
        ppid: 1,
        startedAtMs: nowMs - (1 * 3600 + 2 * 60 + 3) * 1000,
        commandLine: 'proc2'
      },
      {
        pid: 103,
        ppid: 1,
        startedAtMs: nowMs - (2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000,
        commandLine: 'proc3 arg1 arg2'
      }
    ])
  })

  it('sets startedAtMs to null when etime cannot be parsed', () => {
    const text = '  200     1  unparseable-etime my-command'
    const rows = parsePsProcesses(text, 1000)
    expect(rows).toEqual([
      {
        pid: 200,
        ppid: 1,
        startedAtMs: null,
        commandLine: 'my-command'
      }
    ])
  })
})

describe('endBackgroundCommand', () => {
  it('kills only the root process and reports ended pids', async () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'server' },
      { pid: 200, ppid: 100, startedAtMs: 2000, commandLine: 'pwsh -Command ping 127.0.0.1' },
      { pid: 300, ppid: 200, startedAtMs: 2050, commandLine: 'ping 127.0.0.1' }
    ]
    const killed: number[] = []
    const deps: EndCommandDeps = {
      platform: 'win32',
      listProcesses: async () => rows,
      killTree: async (pid) => {
        killed.push(pid)
      }
    }

    const result = await endBackgroundCommand(100, 'ping 127.0.0.1', 2000, deps)
    expect(killed).toEqual([200])
    expect(result).toEqual({ ended: [200] })
  })

  it('returns reason when no running process matches the command', async () => {
    const rows: ProcessRow[] = [
      { pid: 100, ppid: 1, startedAtMs: 1000, commandLine: 'server' },
      { pid: 200, ppid: 100, startedAtMs: 2000, commandLine: 'ls -la' }
    ]
    const deps: EndCommandDeps = {
      platform: 'linux',
      listProcesses: async () => rows,
      killTree: async () => {}
    }

    const result = await endBackgroundCommand(100, 'ping 127.0.0.1', 2000, deps)
    expect(result).toEqual({
      ended: [],
      reason: 'no running process matched the command'
    })
  })

  it('returns reason when serverPid is unknown or invalid', async () => {
    const result = await endBackgroundCommand(0, 'ping', 1000)
    expect(result).toEqual({
      ended: [],
      reason: 'the language server process is unknown'
    })

    const negative = await endBackgroundCommand(-5, 'ping', 1000)
    expect(negative).toEqual({
      ended: [],
      reason: 'the language server process is unknown'
    })
  })

  it('reports reason when killTree throws for all roots', async () => {
    const rows: ProcessRow[] = [
      { pid: 200, ppid: 100, startedAtMs: 2000, commandLine: 'ping 127.0.0.1' }
    ]
    const deps: EndCommandDeps = {
      platform: 'win32',
      listProcesses: async () => rows,
      killTree: async () => {
        throw new Error('Access is denied')
      }
    }

    const result = await endBackgroundCommand(100, 'ping 127.0.0.1', 2000, deps)
    expect(result).toEqual({
      ended: [],
      reason: 'the process could not be ended'
    })
  })

  it('reports reason when listing processes fails', async () => {
    const deps: EndCommandDeps = {
      platform: 'win32',
      listProcesses: async () => {
        throw new Error('Command failed')
      },
      killTree: async () => {}
    }

    const result = await endBackgroundCommand(100, 'ping 127.0.0.1', 2000, deps)
    expect(result).toEqual({
      ended: [],
      reason: 'the process list could not be read'
    })
  })
})
