import { useEffect } from 'react';
import { PRODUCT_NAME } from './config.ts';

/** Names the browser tab and screen-reader page title: "Trash - Manila". */
export function usePageTitle(page: string): void {
  useEffect(() => {
    document.title = `${page} - ${PRODUCT_NAME}`;
  }, [page]);
}
