/**
 * Host tab kind of the plugin's own pages.
 *
 * The side-chat page is namespaced so the official
 * `@deepseek-ai/dsh-client-ui-sidechat` plugin can own the plain `sidechat`
 * kind: the host allows one implementation per kind, and a bare `sidechat`
 * would make the two plugins collide at registration time.
 */
export const SIDECHAT_NATIVE_KIND = 'dsh-better-sidebar:sidechat'
