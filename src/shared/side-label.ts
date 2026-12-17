/**
 * The durable label prefix of a side chat's subagent descriptor.
 *
 * Side threads were created as continuable subagent children and carried this
 * prefix on their descriptor, which is what the topology views use to keep
 * them OUT of the subagent tree. The plugin's own side-chat backend is gone
 * (the official plugin owns side conversations now), but sessions created by
 * older releases still exist and must keep being filtered, so the prefix stays
 * a shared constant.
 */
export const SIDE_LABEL_PREFIX = 'Side: '
