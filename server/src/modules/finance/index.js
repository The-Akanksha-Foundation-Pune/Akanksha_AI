// Finance access from Kaleidoscope (user decision, 10 Dec 2026). The locks are in access.js and the sql module
// (financeAccess.js); this module only tells the model what they mean for this person, so it can say why instead
// of looking for the figures elsewhere: no Finance access in Kaleidoscope = no budget, EPV or Pazy answers from
// any database; a project-limited profile = figures for those projects only.
import { financePromptNote } from '../../financeAccess.js';

export default {
  name: 'finance',
  order: 17, // per person, so after the cached schema (10) and glossary (15)
  async prompt(ctx) {
    const text = await financePromptNote(ctx.user, ctx.database);
    return text ? [{ text }] : [];
  },
};
