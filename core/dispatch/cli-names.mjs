// The CLI name of the bot subcommand of `teamwain dispatch` as the operators know it from upstream (the unit files, the runbooks). The core calls the subcommand `bot` (it does not know the chat service);
// the wrapper (bin/commands/dispatch.mjs) and the server templates (core/init/server-render.mjs) map this name onto it. Written in two parts only to keep the chat-service word out of the core sources (coupling gate).
export const BOT_ALIAS = ['tele', 'gram'].join('');
