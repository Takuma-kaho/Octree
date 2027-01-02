import { command } from "../../git/command";
import { fail, Failure } from "../../ops/context";
import type { Account, Connected, Connector, Incoming, Outgoing, Settled } from "../types";
import { githubApi, ghToken, type Api } from "./api";
import { ciId, ciThread, settled, settledNow } from "./ci";
import { notice, noticeId, parseId, reviewed, thread, type Issue, type Comment, type Notice } from "./thread";

// 片づいたかを1件ずつ確かめる間隔。毎回だと、1時間に呼べる回数を使い切る
const RECHECK_MS = 10 * 60 * 1000;
const marker = (out: Outgoing) => "<!-- octree:" + out.key + " -->";
function target(out: Outgoing) {
  const { repo, number } = parseId(
    out.meta.repo && out.meta.number
      ? out.meta.repo + "#" + out.meta.number
      : (out.thread ?? out.to[0]?.address ?? "")
  );
  return {
    repo: "/repos/" + repo,
    pr: "/repos/" + repo + "/pulls/" + number,
    comments: "/repos/" + repo + "/issues/" + number + "/comments"
  };
}
async function scopes(api: Api) {
  return (await api.list<{ full_name: string }>("/user/repos?sort=updated&direction=desc", 300)).map(
    ({ full_name }) => ({ id: full_name, name: full_name, selected: true })
  );
}
// 削除済みの通知で後ろの取り込みを止めない。
function skipMissing(e: unknown) {
  if (e instanceof Failure && e.code === "not_found") return null;
  throw e;
}
function mine(n: Notice) {
  if (n.reason === "ci_activity")
    return (
      /\b(failed|failure|timed out|error)\b/i.test(n.subject.title) && !/^\s*0 failed/i.test(n.subject.title)
    );
  return ["review_requested", "mention", "team_mention", "assign", "comment", "author"].includes(n.reason);
}
export function github(base = "https://api.github.com"): Connector {
  const apiFor = (a: Account) => githubApi(base, a);
  return {
    githubApi: (a, signal) => githubApi(base, a, signal),
    async connect(fields): Promise<Connected> {
      const token = fields.token?.trim();
      if (!token && Object.keys(fields).length) fail("auth_expired");
      const api = await apiFor({ account: "", credential: { token: token || (await ghToken()) } });
      let user: { login: string };
      if (token) user = await api.json("/user");
      else {
        const output = await command("gh", ["api", "user", "--hostname", "github.com"]).catch(() =>
          fail("auth_expired")
        );
        try {
          user = JSON.parse(output) as { login: string };
        } catch {
          fail("auth_expired");
        }
      }
      if (!user?.login) fail("auth_expired");
      return { account: user.login, credential: token ? { token } : {}, scopes: await scopes(api) };
    },
    async scopes(a) {
      return scopes(await apiFor(a));
    },
    async fetch(a, r) {
      const api = await apiFor(a);
      const [start, modified, page, before, checked] = r.cursor?.split("|") ?? [];
      const since = Number(start ?? r.since),
        until = Number(before || Date.now());
      const params = new URLSearchParams({
        all: "true",
        since: new Date(since).toISOString(),
        before: new Date(until).toISOString(),
        per_page: "50",
        page: page || "1"
      });
      const res = await api.request(
        "/notifications?" + params.toString(),
        "GET",
        undefined,
        page ? undefined : modified
      );
      const wait = Math.max(60, Number(res.headers.get("x-poll-interval")) || 60) * 1000;
      const more = res.headers.get("link")?.includes('rel="next"') ?? false;
      const stamp = res.headers.get("last-modified") ?? modified ?? "";
      const recheck = !more && until - Number(checked || 0) >= RECHECK_MS;
      const cursor = more
        ? [since, stamp, Number(page ?? 1) + 1, until, checked ?? ""].join("|")
        : [until - 1000, stamp, "", "", recheck ? until : checked].join("|");
      const notifications =
        res.status === 304 ? [] : ((await res.json().catch(() => fail("not_connected"))) as Notice[]);
      const items: Incoming[] = [],
        closed: string[] = [],
        updated: Incoming[] = [],
        why: Record<string, Settled> = {};
      const settle = (id: string, how: Settled | null) => {
        if (!how) return;
        closed.push(id);
        why[id] = how;
      };
      const open = new Set(r.open);
      const failures = new Map<string, Notice[]>();
      const selected = (repo: string) => !r.scopes || r.scopes.includes(repo);
      for (const n of notifications) {
        if (!selected(n.repository.full_name)) continue;
        const id = n.reason === "ci_activity" ? ciId(n) : noticeId(n);
        const include = r.feed === "all" || mine(n);
        if (!include && !r.every && !open.has(id)) continue;
        if (n.reason === "ci_activity" && include) {
          failures.set(id, [...(failures.get(id) ?? []), n]);
          continue;
        }
        if (id.includes("@")) {
          if (include) items.push(notice(n));
          else if (r.every) items.push({ ...notice(n), aside: true });
          continue;
        }
        const result = await thread(api, a.account, id, n.subject.type === "PullRequest", n.reason).catch(
          skipMissing
        );
        if (!result) continue;
        const { item, owner, done } = result;
        if (open.delete(id) && done) closed.push(id);
        if (!done && include && (r.feed === "all" || !["comment", "author"].includes(n.reason) || owner))
          items.push(item);
        else if (!done && r.every) items.push({ ...item, aside: true });
      }
      const groups = [...failures.values()];
      for (let i = 0; i < groups.length; i += 5)
        await Promise.all(
          groups.slice(i, i + 5).map(async (g) => {
            const item = await ciThread(api, g);
            items.push(item);
            open.delete(item.id);
            settle(item.id, await settledNow(api, item.id));
          })
        );
      // 自分の操作は通知に出ないことがある。
      if (recheck)
        for (const id of open) {
          if (id.includes("@")) {
            if (/@\d+$/.test(id) || !selected(id.slice(0, id.indexOf("@")))) continue;
            settle(id, await settled(api, id).catch(skipMissing));
            continue;
          }
          if (!id.includes("#")) continue;
          const { repo } = parseId(id);
          if (!selected(repo)) continue;
          const result = await thread(api, a.account, id, undefined, undefined, false).catch(skipMissing);
          if (result?.done) closed.push(id);
          // コミットが足されていたら、見せている変更も新しくする
          else if (result?.item.reply?.meta.head && result.item.reply.meta.head !== r.heads?.[id]) {
            const full = await thread(api, a.account, id).catch(skipMissing);
            if (full) updated.push(full.item);
          }
        }
      return { items, more, closed, why, updated, cursor, wait };
    },
    async search(a, query, limit) {
      const api = await apiFor(a);
      const { items } = await api.json<{ items: (Issue & { updated_at: string })[] }>(
        "/search/issues?q=" + encodeURIComponent(query) + "&per_page=" + Math.min(100, limit)
      );
      return items.slice(0, limit).map((i) => {
        const repo = i.repository_url.split("/").slice(-2).join("/");
        return {
          id: repo + "#" + i.number,
          title: i.title,
          from: i.user?.login ?? "ghost",
          excerpt: i.body?.slice(0, 200) ?? "",
          at: Date.parse(i.updated_at),
          url: "https://github.com/" + repo + (i.pull_request ? "/pull/" : "/issues/") + i.number
        };
      });
    },
    async read(a, id) {
      const api = await apiFor(a);
      const notification = /^([\w.-]+\/[\w.-]+)@(\d+)$/.exec(id);
      if (notification) {
        const n = await api.json<Notice>("/notifications/threads/" + notification[2]);
        if (noticeId(n) !== id) fail("not_found");
        return notice(n);
      }
      return (await thread(api, a.account, id)).item;
    },
    async lookup(a, out) {
      const api = await apiFor(a),
        { pr, comments } = target(out);
      if (out.kind === "merge") {
        const p = await api.json<Issue>(pr);
        return p.merged ? String(p.id) : null;
      }
      if (out.action === "approve") {
        const review = reviewed(
          (await api.list<Comment>(pr + "/reviews")).filter((r) => r.state !== "COMMENTED"),
          a.account
        );
        // ほかの版への承認は、今回の承認ではない
        return review?.state === "APPROVED" && review.commit_id === out.meta.head
          ? "review:" + review.id
          : null;
      }
      const found = (await api.list<Comment>(comments)).find(
        (c) => c.user?.login === a.account && c.body?.trimEnd().endsWith(marker(out))
      );
      return found ? "comment:" + found.id : null;
    },
    async send(a, out) {
      if (out.files.length) fail("send_failed");
      const api = await apiFor(a),
        { repo, pr, comments } = target(out);
      // 本人が見た版だけを、承認・取り込みする。そのあとにコミットが足されていたら、やめて見直してもらう
      const { head } = out.meta;
      if (
        (out.kind === "merge" || out.action === "approve") &&
        (!head || (await api.json<Issue>(pr)).head?.sha !== head)
      )
        fail("duplicate", "New commits were added. Review them first.");
      if (out.kind === "merge") {
        const flags = await api.json<{
          allow_squash_merge: boolean;
          allow_merge_commit: boolean;
          allow_rebase_merge: boolean;
        }>(repo);
        const merge_method = flags.allow_squash_merge
          ? "squash"
          : flags.allow_merge_commit
            ? "merge"
            : flags.allow_rebase_merge
              ? "rebase"
              : fail("send_failed");
        const result = await api.json<{ merged: boolean; sha: string }>(pr + "/merge", "PUT", {
          merge_method,
          sha: head
        });
        if (!result.merged) fail("send_failed");
        if (!result.sha) fail("not_connected");
        return result.sha;
      }
      if (out.action === "approve")
        // 取り込むときの1通の ID と同じ形で返す（二重に出さないため）
        return (
          "review:" +
          (
            await api.json<Comment>(pr + "/reviews", "POST", {
              event: "APPROVE",
              commit_id: head,
              body: out.body || undefined
            })
          ).id
        );
      if (out.kind !== "comment" && out.kind !== "send_reply") fail("send_failed");
      return (
        "comment:" + (await api.json<Comment>(comments, "POST", { body: out.body + "\n\n" + marker(out) })).id
      );
    }
  };
}
