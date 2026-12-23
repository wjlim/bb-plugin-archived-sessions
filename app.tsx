// bb-plugin-archived-sessions — frontend: a sidebar page listing archived
// threads grouped by project, with search, open, and restore.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  definePluginApp,
  useBbNavigate,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { ArchivedSession, ListOutput, ProjectGroup, rpcContract } from "./server";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function useArchived() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<ListOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause));
  }, []);
  const refetch = useCallback(() => {
    rpc.call("archived_list", null).then((result) => {
      setData(result);
      setError(null);
    }, report);
  }, [rpc, report]);
  useEffect(() => {
    refetch();
  }, [refetch]);
  useRealtime("archived-changed", refetch);
  const restore = useCallback(
    (threadId: string) => {
      rpc.call("archived_unarchive", { threadId }).then(refetch, report);
    },
    [rpc, refetch, report],
  );
  return { data, error, refetch, restore };
}

function formatDate(value: number | null): string {
  return value === null ? "" : new Date(value).toLocaleDateString();
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

function SessionRow({
  session,
  onOpen,
  onRestore,
}: {
  session: ArchivedSession;
  onOpen: () => void;
  onRestore: () => void;
}) {
  return (
    <li className="flex items-center gap-3 py-2.5 text-sm">
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 text-left hover:underline"
      >
        <span className="block truncate font-medium">{session.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {session.providerId ?? "unknown provider"} · {session.id}
        </span>
      </button>
      <span className="shrink-0 text-xs text-muted-foreground">
        {formatDate(session.archivedAt)}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={`Restore "${session.title}"`}
        onClick={onRestore}
      >
        <Icon name="ArchiveRestore" className="size-4" />
      </Button>
    </li>
  );
}

function ProjectSection({
  group,
  forceOpen,
  onOpen,
  onRestore,
}: {
  group: ProjectGroup;
  forceOpen: boolean;
  onOpen: (threadId: string) => void;
  onRestore: (threadId: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const expanded = open || forceOpen;
  return (
    <section className="rounded-lg border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
      >
        <Icon
          name="ChevronRight"
          className={cn("size-4 shrink-0 transition-transform", expanded && "rotate-90")}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{group.name}</span>
          {group.path === null ? null : (
            <span className="block truncate text-xs text-muted-foreground">{group.path}</span>
          )}
        </span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
          {group.sessions.length}
        </span>
      </button>
      {expanded ? (
        <ul className="divide-y divide-border border-t border-border px-4">
          {group.sessions.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              onOpen={() => onOpen(session.id)}
              onRestore={() => onRestore(session.id)}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ArchivePage() {
  const { data, error, refetch, restore } = useArchived();
  const navigate = useBbNavigate();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const groups = useMemo(() => {
    if (data === null) return [];
    if (needle === "") return data.projects;
    return data.projects
      .map((project) => {
        const projectMatch = project.name.toLowerCase().includes(needle);
        const sessions = projectMatch
          ? project.sessions
          : project.sessions.filter(
              (s) => s.title.toLowerCase().includes(needle) || s.id.includes(needle),
            );
        return { ...project, sessions };
      })
      .filter((project) => project.sessions.length > 0);
  }, [data, needle]);

  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto box-border w-full max-w-3xl px-4 pb-4 pt-3 md:px-5 md:pt-4">
        <div className="flex items-center gap-2">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search archived sessions by title, id, or project"
            aria-label="Search archived sessions"
          />
          <Button variant="outline" onClick={refetch}>
            <Icon name="RefreshCw" className="size-4" />
            Refresh
          </Button>
        </div>
        {error === null ? null : (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="mt-4 space-y-3">
          {data === null ? (
            <EmptyState>Loading archived sessions…</EmptyState>
          ) : groups.length === 0 ? (
            <EmptyState>
              {needle === "" ? "No archived sessions." : "No archived sessions match your search."}
            </EmptyState>
          ) : (
            groups.map((group) => (
              <ProjectSection
                key={group.id}
                group={group}
                forceOpen={needle !== ""}
                onOpen={(threadId) => navigate.toThread(threadId)}
                onRestore={restore}
              />
            ))
          )}
        </div>
        {data === null ? null : (
          <p className="mt-3 text-xs text-muted-foreground">{data.total} archived sessions</p>
        )}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "archive",
    title: "Archive",
    icon: "Archive",
    path: "archive",
    component: ArchivePage,
  });
});
