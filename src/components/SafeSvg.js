// Android's native SVG renderer throws on NaN/Infinity (in numbers or in path/points strings) and that
// takes the whole screen down. These wrappers drop any shape with an invalid coordinate instead.
import React from 'react';
import Svg, * as S from 'react-native-svg';

const BAD = /NaN|Infinity|undefined/;
const okNum = (v) => v === undefined || v === null || typeof v !== 'number' || Number.isFinite(v);
const NUM_KEYS = ['x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'width', 'height', 'rx', 'ry', 'strokeWidth', 'fontSize'];
function safe(Comp, strKey) {
  const Wrapped = (props) => {
    for (const k of NUM_KEYS) if (!okNum(props[k])) return null;
    if (strKey) {
      const s = props[strKey];
      if (typeof s !== 'string' || !s.trim() || BAD.test(s)) return null;
    }
    return <Comp {...props} />;
  };
  Wrapped.displayName = `Safe${Comp.displayName || Comp.name || 'Svg'}`;
  return Wrapped;
}
export default Svg;
export const Line = safe(S.Line);
export const Rect = safe(S.Rect);
export const Circle = safe(S.Circle);
export const Text = safe(S.Text);
export const Path = safe(S.Path, 'd');
export const Polyline = safe(S.Polyline, 'points');
export const Polygon = safe(S.Polygon, 'points');
