import { createContext, useContext } from 'react';

/** True inside `HintTooltips`: descriptions show as an info icon with a tooltip. */
export const HintsAsTooltips = createContext(false);

export const useHintTooltips = () => useContext(HintsAsTooltips);
