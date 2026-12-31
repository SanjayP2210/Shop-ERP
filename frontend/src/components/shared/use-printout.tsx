import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Prints something that is not on the page, with the dialog of the browser, which also saves it as a PDF. The style
 * sheet hides everything else on paper.
 */
export function usePrintout(): { print: (content: ReactNode) => void; printout: ReactNode } {
  const [content, setContent] = useState<ReactNode>(null);

  useEffect(() => {
    if (content === null) return;
    const finish = () => setContent(null);
    window.addEventListener("afterprint", finish);
    // Once it is laid out.
    const timer = setTimeout(() => window.print());
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", finish);
    };
  }, [content]);

  return {
    print: setContent,
    printout: content !== null && createPortal(<div className="printout">{content}</div>, document.body),
  };
}
