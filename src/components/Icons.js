import React from 'react';
import { C } from '../theme';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

// Simple line icons for the bottom bar and menu (no icon font needed)
export function Icon({ name, size = 22, color = C.text, sw = 1.8 }) {
  const p = { stroke: color, strokeWidth: sw, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'home' && <><Path d="M3 11l9-7 9 7" {...p} /><Path d="M5 10v10h14V10" {...p} /><Path d="M10 20v-6h4v6" {...p} /></>}
      {name === 'setups' && <><Path d="M3 17l5-5 4 4 8-8" {...p} /><Path d="M15 8h5v5" {...p} /></>}
      {name === 'search' && <><Circle cx="11" cy="11" r="6.5" {...p} /><Line x1="16" y1="16" x2="21" y2="21" {...p} /></>}
      {name === 'star' && <Path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" {...p} />}
      {name === 'refresh' && <><Path d="M20 12a8 8 0 1 1-2.6-5.9" {...p} /><Path d="M20 4v5h-5" {...p} /></>}
      {name === 'check' && <Path d="M5 12.5l4.5 4.5L19 7.5" {...p} />}
      {name === 'menu' && <><Line x1="4" y1="7" x2="20" y2="7" {...p} /><Line x1="4" y1="12" x2="20" y2="12" {...p} /><Line x1="4" y1="17" x2="20" y2="17" {...p} /></>}
      {name === 'back' && <Path d="M15 5l-7 7 7 7" {...p} />}
      {name === 'bell' && <><Path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z" {...p} /><Path d="M10 20a2 2 0 004 0" {...p} /></>}
      {name === 'wallet' && <><Rect x="3" y="6" width="18" height="13" rx="2" {...p} /><Path d="M16 12.5h2" {...p} /><Path d="M3 9h18" {...p} /></>}
      {name === 'rocket' && <><Path d="M12 3c3 2 5 5 5 9l-2 4H9l-2-4c0-4 2-7 5-9z" {...p} /><Circle cx="12" cy="10" r="1.6" {...p} /><Path d="M9 16l-2 4M15 16l2 4" {...p} /></>}
      {name === 'chart' && <><Path d="M4 20V4" {...p} /><Path d="M4 20h16" {...p} /><Rect x="7" y="11" width="3" height="6" {...p} /><Rect x="12" y="7" width="3" height="10" {...p} /><Rect x="17" y="13" width="3" height="4" {...p} /></>}
      {name === 'calendar' && <><Rect x="3.5" y="5" width="17" height="15" rx="2" {...p} /><Path d="M3.5 10h17M8 3v4M16 3v4" {...p} /></>}
      {name === 'trophy' && <><Path d="M8 4h8v5a4 4 0 01-8 0z" {...p} /><Path d="M8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4M12 13v4M8 20h8" {...p} /></>}
      {name === 'info' && <><Circle cx="12" cy="12" r="8.5" {...p} /><Path d="M12 11v5M12 8v.5" {...p} /></>}
      {name === 'close' && <><Line x1="6" y1="6" x2="18" y2="18" {...p} /><Line x1="18" y1="6" x2="6" y2="18" {...p} /></>}
    </Svg>
  );
}
