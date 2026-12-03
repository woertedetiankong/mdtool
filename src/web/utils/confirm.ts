/**
 * Ask before throwing away unsaved work. Returns true when it is fine to proceed
 * (nothing to lose, or the user agreed to discard).
 */
export function confirmDiscard(dirty: boolean, message = '有未保存的修改，确定要放弃吗？'): boolean {
  if (!dirty) return true;
  return window.confirm(message);
}
