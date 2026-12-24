import { fail } from "../../ops/context";
import type { Connector } from "../types";
import { folders, mailbox, search } from "./mailbox";
import { messageId, sessions, timed, type Options } from "./transport";

export function gmail(options: Options = {}): Connector {
  const pool = sessions(options);
  return {
    async connect(fields) {
      const account = fields.email?.trim() ?? "";
      const credential = { email: account, app_password: fields.app_password?.replace(/\s/g, "") ?? "" };
      if (!account || !credential.app_password) fail("auth_expired");
      return pool.imap({ account, credential }, async (c) => ({
        account,
        credential,
        scopes: (await folders(c)).scopes
      }));
    },
    scopes: (a) => pool.imap(a, async (c) => (await folders(c)).scopes),
    fetch: (a, request) => pool.imap(a, async (c) => (await mailbox(c, a.account)).fetch(request)),
    search: (a, query, limit) => pool.imap(a, async (c) => (await mailbox(c, a.account)).hits(query, limit)),
    read: (a, id) => pool.imap(a, async (c) => (await mailbox(c, a.account)).read(id)),
    send: pool.send,
    lookup: (a, out) =>
      pool.imap(
        a,
        async (c) => {
          const id = messageId(out.key);
          for (const path of (await folders(c)).paths) {
            await timed(c.mailboxOpen(path, { readOnly: true }));
            if (
              (await search(c, { gmailraw: "rfc822msgid:" + id.slice(1, -1) })).length ||
              (await search(c, { header: { "X-Google-Original-Message-ID": id } })).length
            )
              return id;
          }
          return null;
        },
        "send"
      ),
    archive: (a, id, archived) =>
      pool.imap(
        a,
        async (c) => {
          if (!/^\d{1,20}$/.test(id)) fail("invalid_request");
          const { paths } = await folders(c);
          let found = false;
          for (const path of paths) {
            await timed(c.mailboxOpen(path));
            const ids = await search(c, { threadId: id });
            if (!ids.length) continue;
            found = true;
            const method = archived ? "messageFlagsRemove" : "messageFlagsAdd";
            if (!(await timed(c[method](ids, ["\\Inbox"], { uid: true, useLabels: true, silent: true }))))
              fail("not_connected");
          }
          if (!found && !archived) fail("not_found");
        },
        "send"
      ),
    close: (a) => pool.close(a)
  };
}
