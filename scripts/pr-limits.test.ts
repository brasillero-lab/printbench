import { createRequire } from "node:module"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const require = createRequire(import.meta.url)
const limits = require(resolve(import.meta.dirname, "../.github/scripts/pr-limits.cjs")) as {
  CLOSING_LABEL: string
  CONFLICT_IDLE_MS: number
  KEEP_OPEN_LABEL: string
  NOTICE_MS: number
  OPEN_LIMIT: number
  REBASE_LABEL: string
  SAME_MOMENT_MS: number
  VOUCH_DENOUNCED_LABEL: string
  VOUCH_TRUSTED_LABEL: string
  VOUCH_UNVOUCHED_LABEL: string
  decide: (pr: PrNode, exempt: boolean, now: number) => string
  enforceOpenLimit: (args: {
    github: unknown
    context: unknown
    core: Logger
    dryRun: boolean
  }) => Promise<void>
  parseMaintainers: (text: string) => Set<string>
  parseVouchList: (text: string) => { vouched: Set<string>; denounced: Set<string> }
  resolveAuthorTrust: (args: {
    github: unknown
    context: unknown
    author: { login?: string; type?: string; __typename?: string }
    maintainers: Set<string>
    vouchList: { vouched: Set<string>; denounced: Set<string> }
    collabCache: Map<string, boolean>
  }) => Promise<"trusted" | "unvouched" | "denounced">
  syncIssueVouch: (args: {
    github: unknown
    context: unknown
    core: Logger
    issues: Array<{ number: number; state: string; user?: { login: string } }>
    closeDenounced?: boolean
  }) => Promise<void>
  syncPrVouch: (args: {
    github: unknown
    context: unknown
    core: Logger
    targets: Array<{ number: number; user: string; userType?: string }>
  }) => Promise<void>
}

interface Logger {
  info: (m: string) => void
  notice: (m: string) => void
  warning: (m: string) => void
}

interface PrNode {
  number: number
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"
  baseRefName: string
  updatedAt: string
  labels: { nodes: Array<{ name: string }> }
  timelineItems: { nodes: Array<{ createdAt: string; label?: { name: string } }> }
}

const BASE_TIME = Date.parse("2026-12-21T12:00:00Z")

function makePr(overrides: Partial<PrNode> = {}): PrNode {
  return {
    number: 10,
    mergeable: "MERGEABLE",
    baseRefName: "main",
    updatedAt: new Date(BASE_TIME).toISOString(),
    labels: { nodes: [] },
    timelineItems: { nodes: [] },
    ...overrides,
  }
}

describe("parseMaintainers", () => {
  it("parses valid entries and ignores comments and blank lines", () => {
    const logins = limits.parseMaintainers("# team\n\ngithub:Brasillero\ngithub:second-user\n")
    expect([...logins]).toEqual(["brasillero", "second-user"])
  })

  it("fails closed on empty, malformed, or duplicate lists", () => {
    expect(() => limits.parseMaintainers("# only comments\n")).toThrow(/no entries/)
    expect(() => limits.parseMaintainers("brasillero\n")).toThrow(/malformed entry/)
    expect(() => limits.parseMaintainers("github:a\ngithub:A\n")).toThrow(/duplicate entry/)
  })
})

describe("parseVouchList", () => {
  it("parses vouched users and denounced users with reasons", () => {
    const parsed = limits.parseVouchList(
      "# trust list\ngithub:Brasillero\ngithub:maker-1\n-github:spammer Automated spam\n",
    )
    expect([...parsed.vouched]).toEqual(["brasillero", "maker-1"])
    expect([...parsed.denounced]).toEqual(["spammer"])
  })

  it("fails closed on conflicting, duplicate, malformed, or empty lists", () => {
    expect(() => limits.parseVouchList("# empty\n")).toThrow(/no entries/)
    expect(() => limits.parseVouchList("github:a\n-github:A spam\n")).toThrow(/both vouched and denounced/)
    expect(() => limits.parseVouchList("github:a\ngithub:A\n")).toThrow(/duplicate entry/)
    expect(() => limits.parseVouchList("invalid-entry\n")).toThrow(/malformed entry/)
  })
})

describe("resolveAuthorTrust", () => {
  const makeGithub = (permission = "read") => ({
    rest: {
      repos: {
        getCollaboratorPermissionLevel: async () => ({ data: { permission } }),
      },
    },
  })
  const context = { repo: { owner: "brasillero-lab", repo: "printbench" } }

  it("classifies bots, maintainers, write collaborators, vouched, denounced, and unvouched authors", async () => {
    const maintainers = new Set(["brasillero"])
    const vouchList = { vouched: new Set(["trusted-maker"]), denounced: new Set(["spam-bot"]) }

    expect(
      await limits.resolveAuthorTrust({
        github: makeGithub("read"),
        context,
        author: { login: "dependabot[bot]", type: "Bot" },
        maintainers,
        vouchList,
        collabCache: new Map(),
      }),
    ).toBe("trusted")

    expect(
      await limits.resolveAuthorTrust({
        github: makeGithub("read"),
        context,
        author: { login: "trusted-maker", type: "User" },
        maintainers,
        vouchList,
        collabCache: new Map(),
      }),
    ).toBe("trusted")

    expect(
      await limits.resolveAuthorTrust({
        github: makeGithub("write"),
        context,
        author: { login: "collab", type: "User" },
        maintainers,
        vouchList,
        collabCache: new Map(),
      }),
    ).toBe("trusted")

    expect(
      await limits.resolveAuthorTrust({
        github: makeGithub("read"),
        context,
        author: { login: "spam-bot", type: "User" },
        maintainers,
        vouchList,
        collabCache: new Map(),
      }),
    ).toBe("denounced")

    expect(
      await limits.resolveAuthorTrust({
        github: makeGithub("read"),
        context,
        author: { login: "new-user", type: "User" },
        maintainers,
        vouchList,
        collabCache: new Map(),
      }),
    ).toBe("unvouched")
  })
})

describe("decide", () => {
  it("skips PRs carrying triage:keep-open", () => {
    const pr = makePr({
      mergeable: "CONFLICTING",
      labels: { nodes: [{ name: limits.KEEP_OPEN_LABEL }, { name: limits.CLOSING_LABEL }] },
    })
    expect(limits.decide(pr, false, BASE_TIME + limits.NOTICE_MS * 2)).toBe("skip")
  })

  it("handles 72h triage:closing notice window and clears on activity", () => {
    const labeledAt = new Date(BASE_TIME).toISOString()
    const base = makePr({
      updatedAt: labeledAt,
      labels: { nodes: [{ name: limits.CLOSING_LABEL }] },
      timelineItems: { nodes: [{ createdAt: labeledAt, label: { name: limits.CLOSING_LABEL } }] },
    })

    expect(limits.decide(base, false, BASE_TIME + limits.NOTICE_MS - 1_000)).toBe("skip")
    expect(limits.decide(base, false, BASE_TIME + limits.NOTICE_MS)).toBe("close-notice")

    const active = makePr({
      ...base,
      updatedAt: new Date(BASE_TIME + limits.SAME_MOMENT_MS + 1_000).toISOString(),
    })
    expect(limits.decide(active, false, BASE_TIME + limits.NOTICE_MS * 2)).toBe("clear-notice")
  })

  it("requests rebase on conflict, clears when mergeable, and closes after 7 idle days", () => {
    const conflicting = makePr({ mergeable: "CONFLICTING" })
    expect(limits.decide(conflicting, false, BASE_TIME)).toBe("request-rebase")
    expect(limits.decide(conflicting, true, BASE_TIME)).toBe("skip")

    const labeledConflict = makePr({
      mergeable: "CONFLICTING",
      labels: { nodes: [{ name: limits.REBASE_LABEL }] },
    })
    expect(limits.decide(labeledConflict, false, BASE_TIME + limits.CONFLICT_IDLE_MS - 1_000)).toBe("skip")
    expect(limits.decide(labeledConflict, false, BASE_TIME + limits.CONFLICT_IDLE_MS)).toBe("close-conflict")
    expect(limits.decide(labeledConflict, true, BASE_TIME + limits.CONFLICT_IDLE_MS)).toBe("clear-rebase")

    const resolved = makePr({
      mergeable: "MERGEABLE",
      labels: { nodes: [{ name: limits.REBASE_LABEL }] },
    })
    expect(limits.decide(resolved, false, BASE_TIME)).toBe("clear-rebase")
  })
})

describe("enforceOpenLimit and vouch label sync", () => {
  function makeStubs(openNumbers: number[], permission = "read", existingLabels: string[] = []) {
    const comments: Array<{ issue_number: number; body: string }> = []
    const closedPrs: number[] = []
    const closedIssues: number[] = []
    const addedLabels: Array<{ issue_number: number; labels: string[] }> = []
    const removedLabels: Array<{ issue_number: number; name: string }> = []
    const logs: string[] = []
    const github = {
      graphql: async () => ({ search: { nodes: openNumbers.map((number) => ({ number })) } }),
      rest: {
        repos: {
          getCollaboratorPermissionLevel: async () => ({ data: { permission } }),
        },
        issues: {
          getLabel: async ({ name }: { name: string }) => ({ data: { name, color: "000000", description: "" } }),
          updateLabel: async () => ({}),
          createLabel: async () => ({}),
          listLabelsOnIssue: async () => ({ data: existingLabels.map((name) => ({ name })) }),
          addLabels: async (req: { issue_number: number; labels: string[] }) => {
            addedLabels.push(req)
          },
          removeLabel: async (req: { issue_number: number; name: string }) => {
            removedLabels.push(req)
          },
          createComment: async (req: { issue_number: number; body: string }) => {
            comments.push(req)
          },
          update: async (req: { issue_number: number; state: string }) => {
            if (req.state === "closed") closedIssues.push(req.issue_number)
          },
        },
        pulls: {
          update: async (req: { pull_number: number; state: string }) => {
            if (req.state === "closed") closedPrs.push(req.pull_number)
          },
        },
      },
    }
    const core: Logger = {
      info: (m: string) => logs.push(m),
      notice: (m: string) => logs.push(m),
      warning: (m: string) => logs.push(m),
    }
    return { github, core, comments, closedPrs, closedIssues, addedLabels, removedLabels, logs }
  }

  function makeContext(author: string, number: number, action = "opened", sender = author) {
    return {
      repo: { owner: "brasillero-lab", repo: "printbench" },
      payload: {
        action,
        sender: { login: sender },
        pull_request: {
          number,
          user: { login: author, type: "User" },
          labels: [],
        },
      },
    }
  }

  it("closes a 4th open PR from an unvouched contributor when enforced, not in dry-run", async () => {
    const dry = makeStubs([1, 2, 3, 4])
    await limits.enforceOpenLimit({
      github: dry.github,
      context: makeContext("external-dev", 4),
      core: dry.core,
      dryRun: true,
    })
    expect(dry.closedPrs).toEqual([])
    expect(dry.comments).toEqual([])

    const live = makeStubs([1, 2, 3, 4])
    await limits.enforceOpenLimit({
      github: live.github,
      context: makeContext("external-dev", 4),
      core: live.core,
      dryRun: false,
    })
    expect(live.closedPrs).toEqual([4])
    expect(live.comments).toHaveLength(1)
    expect(live.comments[0].body).toContain("CONTRIBUTING.md#open-pr-limit")
  })

  it("exempts maintainers, write collaborators, and maintainer reopens", async () => {
    const maintainer = makeStubs([1, 2, 3, 4])
    await limits.enforceOpenLimit({
      github: maintainer.github,
      context: makeContext("brasillero", 4),
      core: maintainer.core,
      dryRun: false,
    })
    expect(maintainer.closedPrs).toEqual([])

    const writer = makeStubs([1, 2, 3, 4], "write")
    await limits.enforceOpenLimit({
      github: writer.github,
      context: makeContext("trusted-collab", 4),
      core: writer.core,
      dryRun: false,
    })
    expect(writer.closedPrs).toEqual([])

    const reopenedByMaintainer = makeStubs([1, 2, 3, 4])
    await limits.enforceOpenLimit({
      github: reopenedByMaintainer.github,
      context: makeContext("external-dev", 4, "reopened", "brasillero"),
      core: reopenedByMaintainer.core,
      dryRun: false,
    })
    expect(reopenedByMaintainer.closedPrs).toEqual([])
  })

  it("syncs vouch labels on PRs and issues from MAINTAINERS.td and VOUCHED.td", async () => {
    const prStub = makeStubs([], "read", [limits.VOUCH_UNVOUCHED_LABEL])
    await limits.syncPrVouch({
      github: prStub.github,
      context: { repo: { owner: "brasillero-lab", repo: "printbench" } },
      core: prStub.core,
      targets: [{ number: 12, user: "brasillero", userType: "User" }],
    })
    expect(prStub.removedLabels).toEqual([
      { owner: "brasillero-lab", repo: "printbench", issue_number: 12, name: limits.VOUCH_UNVOUCHED_LABEL },
    ])
    expect(prStub.addedLabels).toEqual([
      { owner: "brasillero-lab", repo: "printbench", issue_number: 12, labels: [limits.VOUCH_TRUSTED_LABEL] },
    ])

    const issueStub = makeStubs([], "read", [])
    await limits.syncIssueVouch({
      github: issueStub.github,
      context: { repo: { owner: "brasillero-lab", repo: "printbench" } },
      core: issueStub.core,
      issues: [
        { number: 20, state: "open", user: { login: "brasillero" } },
        { number: 21, state: "open", user: { login: "random-reporter" } },
      ],
      closeDenounced: true,
    })
    expect(issueStub.addedLabels).toEqual([
      { owner: "brasillero-lab", repo: "printbench", issue_number: 20, labels: [limits.VOUCH_TRUSTED_LABEL] },
    ])
    expect(issueStub.closedIssues).toEqual([])
  })
})
