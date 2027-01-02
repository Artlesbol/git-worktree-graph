import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const graph = defineSubscription({
  name: "graph.watch",
  input: z.object({ workspaceId: z.string().min(1), initialRoot: z.string().optional() }),
  event: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("connected"), session: z.string(), cached: z.boolean() }),
    z.object({ kind: z.literal("message"), value: z.unknown() }),
  ]),
});

export const send = defineRpc({
  name: "graph.send",
  input: z.object({ session: z.string(), message: z.unknown() }),
  output: z.union([z.literal(true), z.object({ path: z.string() }), z.object({ token: z.string() })]),
});

export const documentParams = z.object({ token: z.string().uuid() });
const snapshot = z.object({
  kind: z.enum(["diff", "revision"]),
  name: z.string(), label: z.string(), text: z.string(), truncated: z.boolean(),
});
export type Snapshot = z.infer<typeof snapshot>;
export const getDocument = defineRpc({
  name: "graph.document",
  input: documentParams.extend({ workspaceId: z.string() }),
  output: snapshot,
});
