export function patchOnce(src, before, after, label) {
  if (src.includes(after)) return src;
  if (!src.includes(before)) throw new Error(`Anchor missing in ${label}: ${before.slice(0, 120)}`);
  return src.replace(before, after);
}

export const normViCheck = (v) =>
  `${v} === 'vi' || ${v}.startsWith('vi-') || ${v} === 'vietnamese' || ${v} === 'tieng viet' || ${v} === 'tieng-viet' || ${v} === 'tiếng việt' || ${v} === 'tiếng-việt'`;
