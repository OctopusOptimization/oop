"use client"

import { type CSSProperties } from "react";
import { CircleCheck, CircleAlert } from "lucide-react";
import { Toaster as Sonner } from "sonner";

export function Toaster({ id }: { id?: string }) {
  return (
    <div className="operation-toast-host">
      <Sonner id={id} position="bottom-right" duration={2600} visibleToasts={2} closeButton
        className="operation-toasts" customAriaLabel="操作提示"
        offset={{ right: "calc(20px + var(--oop-right-inset, 0px))", bottom: "calc(20px + var(--oop-bottom-inset, 0px))" }}
        mobileOffset={{ left: 14, right: 14, bottom: "calc(14px + var(--oop-bottom-inset, 0px))" }}
        toastOptions={{ closeButtonAriaLabel: "关闭提示" }}
        icons={{
          success: <CircleCheck size={17} aria-hidden="true" />,
          error: <CircleAlert size={17} aria-hidden="true" />,
        }}
        style={{
          "--normal-bg": "var(--surface)",
          "--normal-bg-hover": "var(--field)",
          "--normal-text": "var(--ink)",
          "--normal-border": "var(--line)",
          "--normal-border-hover": "var(--strong-line)",
          "--border-radius": "8px",
        } as CSSProperties} />
    </div>
  );
}
