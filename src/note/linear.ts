// Linear calls for `t3-linear-note`, made as the T3 app (the bridge's own token), never as the owner.
import { gql, type Token } from "../linear";
import { Refusal } from "../refusal";

export type Note = { id: string; url: string };

export type NoteApi = {
  /** The issue's id, or a refusal when there's no such issue. */
  issue(identifier: string): Promise<string>;
  create(issueId: string, body: string): Promise<Note>;
  /** Replaces a note's text; null when the note no longer exists. */
  update(commentId: string, body: string): Promise<Note | null>;
};

const notFound = (error: unknown) => error instanceof Error && /\bnot found\b/i.test(error.message);

export const noteApi = (token: Token): NoteApi => ({
  async issue(identifier) {
    try {
      const data = await gql<{ issue: { id: string } }>(token, `query($id: String!) { issue(id: $id) { id } }`, { id: identifier });
      return data.issue.id;
    } catch (error) {
      if (notFound(error)) throw new Refusal(`there's no Linear issue ${identifier}.`);
      throw error;
    }
  },

  async create(issueId, body) {
    const data = await gql<{ commentCreate: { comment: Note } }>(
      token,
      `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { comment { id url } } }`,
      { input: { issueId, body } },
    );
    return data.commentCreate.comment;
  },

  async update(id, body) {
    try {
      const data = await gql<{ commentUpdate: { comment: Note } }>(
        token,
        `mutation($id: String!, $input: CommentUpdateInput!) { commentUpdate(id: $id, input: $input) { comment { id url } } }`,
        { id, input: { body } },
      );
      return data.commentUpdate.comment;
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  },
});
