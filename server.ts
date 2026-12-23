// bb-plugin-archived-sessions — backend.
//
// Reads archived threads through bb.sdk and serves them, grouped by project,
// to the Archive page and the `bb archived-sessions` CLI. Nothing is stored:
// bb's own thread list is the source of truth.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const sessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  providerId: z.string().nullable(),
  archivedAt: z.number().nullable(),
  updatedAt: z.number().nullable(),
  createdAt: z.number().nullable(),
});
export type ArchivedSession = z.infer<typeof sessionSchema>;

const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string().nullable(),
  sessions: z.array(sessionSchema),
});
export type ProjectGroup = z.infer<typeof projectSchema>;

const listOutput = z.object({
  projects: z.array(projectSchema),
  total: z.number(),
});
export type ListOutput = z.infer<typeof listOutput>;

export const rpcContract = defineRpcContract({
  archived_list: { input: z.null(), output: listOutput },
  archived_unarchive: {
    input: z.object({ threadId: z.string() }),
    output: z.object({ ok: z.boolean() }),
  },
});

/** Realtime channel app.tsx listens on. */
const CHANGED = "archived-changed";
const PAGE = 200;
/** Hard stop so a runaway listing can't loop forever. */
const MAX_THREADS = 20_000;

interface RawThread {
  id: string;
  projectId: string;
  title?: string | null;
  titleFallback?: string | null;
  providerId?: string | null;
  archivedAt?: number | null;
  updatedAt?: number | null;
  createdAt?: number | null;
}

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export default async function plugin(bb: BbPluginApi) {
  async function listArchived(): Promise<RawThread[]> {
    const all: RawThread[] = [];
    for (let offset = 0; offset < MAX_THREADS; offset += PAGE) {
      const page = (await bb.sdk.threads.list({
        archived: true,
        includeHidden: true,
        limit: PAGE,
        offset,
      } as never)) as unknown as RawThread[];
      all.push(...page);
      if (page.length < PAGE) break;
    }
    return all;
  }

  async function list(): Promise<ListOutput> {
    const [threads, projectList] = await Promise.all([
      listArchived(),
      bb.sdk.projects.list({ includePersonal: true }) as unknown as Promise<
        Array<{ id: string; name?: string; path?: string | null }>
      >,
    ]);
    const meta = new Map(projectList.map((project) => [project.id, project]));
    const groups = new Map<string, ProjectGroup>();
    for (const thread of threads) {
      let group = groups.get(thread.projectId);
      if (group === undefined) {
        const project = meta.get(thread.projectId);
        group = {
          id: thread.projectId,
          name: project?.name ?? thread.projectId,
          path: project?.path ?? null,
          sessions: [],
        };
        groups.set(thread.projectId, group);
      }
      group.sessions.push({
        id: thread.id,
        title: thread.title ?? thread.titleFallback ?? "(untitled)",
        providerId: thread.providerId ?? null,
        archivedAt: num(thread.archivedAt),
        updatedAt: num(thread.updatedAt),
        createdAt: num(thread.createdAt),
      });
    }
    for (const group of groups.values()) {
      group.sessions.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
    }
    const projects = [...groups.values()].sort(
      (a, b) => (b.sessions[0]?.archivedAt ?? 0) - (a.sessions[0]?.archivedAt ?? 0),
    );
    return { projects, total: threads.length };
  }

  async function unarchive(threadId: string): Promise<boolean> {
    await bb.sdk.threads.unarchive({ threadId });
    bb.realtime.publish(CHANGED, { threadId });
    return true;
  }

  bb.rpc.register(rpcContract, {
    archived_list: () => list(),
    archived_unarchive: async ({ threadId }) => ({ ok: await unarchive(threadId) }),
  });

  // Archiving happens elsewhere in bb; refresh open pages when threads move.
  // Debounced: a burst of thread changes triggers one page refetch.
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = bb.sdk.subscribe({
    event: "thread:changed",
    callback: () => {
      if (refreshTimer !== null) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        bb.realtime.publish(CHANGED, {});
      }, 1500);
    },
  });
  bb.onDispose(() => {
    unsubscribe();
    if (refreshTimer !== null) clearTimeout(refreshTimer);
  });

  const usage = [
    "Usage:",
    "  bb archived-sessions list [--project <id>] [--search <text>] [--json]",
    "  bb archived-sessions restore <thread-id>",
  ].join("\n");
  const formatDate = (value: number | null) =>
    value === null ? "          " : new Date(value).toISOString().slice(0, 10);

  bb.cli.register({
    name: "archived-sessions",
    summary: "List archived bb threads grouped by project, or restore one",
    commands: [
      {
        name: "list",
        summary: "List archived threads grouped by project",
        usage: "bb archived-sessions list [--project <id>] [--search <text>] [--json]",
      },
      {
        name: "restore",
        summary: "Unarchive a thread",
        usage: "bb archived-sessions restore <thread-id>",
      },
    ],
    async run(argv) {
      const json = argv.includes("--json");
      const flagValue = (name: string): string | undefined => {
        const at = argv.indexOf(name);
        return at >= 0 ? argv[at + 1] : undefined;
      };
      const projectId = flagValue("--project");
      const search = flagValue("--search")?.toLowerCase();
      const skip = new Set(
        ["--project", "--search"].flatMap((flag) => {
          const at = argv.indexOf(flag);
          return at >= 0 ? [at, at + 1] : [];
        }),
      );
      const positional = argv.filter(
        (arg, index) => !arg.startsWith("--") && !skip.has(index),
      );
      const [command, target] = positional;

      if (command === "restore") {
        if (target === undefined) return { exitCode: 1, stderr: usage };
        await unarchive(target);
        return { exitCode: 0, stdout: json ? JSON.stringify({ ok: true }) : `Restored ${target}` };
      }
      if (command === "list") {
        const result = await list();
        const projects = result.projects
          .filter((project) => projectId === undefined || project.id === projectId)
          .map((project) => ({
            ...project,
            sessions: project.sessions.filter(
              (session) =>
                search === undefined ||
                session.title.toLowerCase().includes(search) ||
                session.id.includes(search),
            ),
          }))
          .filter((project) => project.sessions.length > 0);
        if (json) return { exitCode: 0, stdout: JSON.stringify({ projects, total: result.total }) };
        if (projects.length === 0) return { exitCode: 0, stdout: "No archived sessions." };
        const text = projects
          .map(
            (project) =>
              `${project.name} (${project.id}) — ${project.sessions.length}\n` +
              project.sessions
                .map((s) => `  ${formatDate(s.archivedAt)}  ${s.id}  ${s.title}`)
                .join("\n"),
          )
          .join("\n\n");
        return { exitCode: 0, stdout: text };
      }
      return { exitCode: command === undefined ? 0 : 1, stdout: usage };
    },
  });
}
