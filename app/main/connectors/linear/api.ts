import { fail, Failure } from "../../ops/context";
import { RateLimited } from "../types";

interface User {
  id: string;
  displayName: string;
  app: boolean;
}
interface Author {
  externalUser?: { displayName: string } | null;
  botActor?: { name: string | null } | null;
}
interface Ref {
  id: string;
}
export interface State extends Ref {
  type: string;
}
export interface Summary extends Ref {
  trashed: boolean | null;
  updatedAt: string;
  completedAt: string | null;
  canceledAt: string | null;
  state: State;
  team: Ref;
  createdAt: string;
  comments: { nodes: { createdAt: string; user: Ref | null }[] };
}
export interface Result extends Ref, Author {
  title: string;
  identifier: string;
  description: string | null;
  url: string;
  creator: User | null;
  updatedAt: string;
}
export interface Comment extends Ref, Author {
  createdAt: string;
  body: string;
  user: User | null;
  parent: Ref | null;
}
export type Issue = Result &
  Omit<Summary, "comments" | "team"> & {
    assignee: Ref | null;
    team: Ref & { name: string; states: { nodes: (State & { name: string; position: number })[] } };
    comments: { nodes: Comment[] };
  };
export interface Notice extends Ref, Author {
  __typename: string;
  issueId: string;
  category: string;
  type: string;
  createdAt: string;
  actor: User | null;
  comment: { id: string; parent: Ref | null } | null;
}
export interface Page<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

interface ResponseBody<T> {
  data?: T;
  errors?: { extensions?: { code?: string } }[];
}
export function linearApi(base: string, token: string, clock: () => number) {
  return async function call<T>(query: string, variables: object = {}): Promise<T> {
    const signal = AbortSignal.timeout(30000);
    try {
      const url = new URL("/graphql", base);
      if (
        url.origin !== "https://api.linear.app" &&
        !(url.hostname === "127.0.0.1" && ["http:", "https:"].includes(url.protocol))
      )
        fail("not_connected");
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: token, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
        signal,
        redirect: "error"
      });
      if (res.status === 401) fail("auth_expired");
      if (res.status >= 500) fail("not_connected");
      const body = (await res.json().catch(() => null)) as ResponseBody<T> | null;
      if (signal.aborted) fail("timeout");
      const codes = body?.errors?.map((e) => e.extensions?.code) ?? [];
      if (codes.includes("AUTHENTICATION_ERROR")) fail("auth_expired");
      if (res.status === 429 || codes.includes("RATELIMITED")) {
        const retry = res.headers.get("retry-after"),
          reset = res.headers.get("x-ratelimit-requests-reset");
        throw new RateLimited(
          retry && Number.isFinite(+retry)
            ? clock() + Number(retry) * 1000
            : reset && Number.isFinite(+reset)
              ? Number(reset)
              : null
        );
      }
      if (!res.ok || codes.length) {
        if ((query === CREATE || query === MOVE) && (res.status >= 400 || codes.length)) fail("send_failed");
        if (
          (query === ISSUE || query === STATE) &&
          (res.status === 404 ||
            codes.includes("ENTITY_NOT_FOUND") ||
            codes.includes("NOT_FOUND") ||
            codes.includes("FORBIDDEN") ||
            res.status === 403)
        )
          fail("not_found");
        fail("not_connected");
      }
      return body?.data ?? fail("not_connected");
    } catch (e) {
      if (e instanceof Failure) throw e;
      fail(signal.aborted ? "timeout" : "not_connected");
    }
  };
}
export type Api = ReturnType<typeof linearApi>;

export const VIEWER = `query Viewer { viewer { id } organization { urlKey } }`;
export const TEAMS = `query Teams($after:String) {
  teams(first:50, after:$after) { nodes { id name } pageInfo { hasNextPage endCursor } }
}`;
export const NOTICES = `query Notices($after:String,$since:DateTimeOrDuration!,$until:DateTimeOrDuration!,$ids:[ID!]) {
  notifications(first:50, after:$after, includeArchived:true, orderBy:createdAt, filter:{createdAt:{gt:$since,lte:$until},id:{in:$ids}}) {
    pageInfo { hasNextPage endCursor }
    nodes { __typename ... on IssueNotification {
      id issueId createdAt category type actor { id displayName app }
      externalUser:externalUserActor { displayName } botActor { name } comment { id parent { id } }
    } }
  }
}`;
export const ISSUE = `query Detail($id:String!) {
  issue(id:$id) {
    id identifier title description url createdAt updatedAt completedAt canceledAt trashed
    creator { id displayName app } externalUser:externalUserCreator { displayName } botActor { name }
    state { id type } assignee { id }
    team { id name states(first:250) { nodes { id name type position } } }
    comments(first:50,orderBy:createdAt) { nodes {
      id body createdAt user { id displayName app } externalUser { displayName } botActor { name } parent { id }
    } }
  }
}`;
export const OPEN = `query Open($ids:[ID!]!) {
  issues(first:50,includeArchived:true,filter:{id:{in:$ids}}) {
    nodes { id trashed team { id } state { id type } completedAt canceledAt updatedAt createdAt
      comments(first:1,orderBy:createdAt) { nodes { createdAt user { id } } }
    }
  }
}`;
export const THREAD = `query Participation($roots:[ID!]!,$user:ID!) {
  comments(first:1,filter:{user:{id:{eq:$user}},or:[{id:{in:$roots}},{parent:{id:{in:$roots}}}]}) { nodes { id } }
}`;
export const SEARCH = `query Search($term:String!,$first:Int!) {
  searchIssues(term:$term,first:$first) { nodes {
    id title identifier url description updatedAt creator { id displayName app }
    externalUser:externalUserCreator { displayName } botActor { name }
  } }
}`;
export const STATE = `query Current($id:String!) { issue(id:$id) { state { id type } trashed } }`;
export const LOOKUP = `query Lookup($id:ID!) { comments(first:1, filter:{id:{eq:$id}}) { nodes { id } } }`;
export const MOVE = `mutation Move($id:String!,$stateId:String!) {
  issueUpdate(id:$id,input:{stateId:$stateId}) { success }
}`;
export const CREATE = `mutation Create($input:CommentCreateInput!) { commentCreate(input:$input) { success comment { id } } }`;
