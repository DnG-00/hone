import { createContext, useContext, type ReactNode } from 'react';

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirm?: string;
  danger?: boolean;
}

export type Ask = (o: ConfirmOptions) => Promise<boolean>;
export const ConfirmContext = createContext<Ask>(async () => false);

/** `const confirm = useConfirm(); if (await confirm({ title })) …` (needs ConfirmProvider). */
export const useConfirm = () => useContext(ConfirmContext);
