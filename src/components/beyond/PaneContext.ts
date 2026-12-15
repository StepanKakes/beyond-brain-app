import { createContext, useContext } from 'react';

/**
 * Jedna vnitřní karta appky. Obrazovky na pozadí zůstávají mountované, takže
 * musí vědět, že nejsou vidět: neposlouchají klávesy a nenačítají data.
 */
export type Pane = {
  active: boolean;
  /** Plocha karty, do které se vykreslují panely přes celou obrazovku. */
  el: HTMLElement | null;
};

export const PaneContext = createContext<Pane>({ active: true, el: null });

export const usePane = () => useContext(PaneContext);
