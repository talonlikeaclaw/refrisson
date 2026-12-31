import type { ComponentPropsWithoutRef, ReactNode } from "react";

export function Panel({ className, ...rest }: ComponentPropsWithoutRef<"section">) {
  return <section className={`panel${className ? ` ${className}` : ""}`} {...rest} />;
}

interface PanelHeadingProps {
  id: string;
  icon?: ReactNode;
  level?: 2 | 3;
  children: ReactNode;
}

export function PanelHeading({ id, icon, level = 2, children }: PanelHeadingProps) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className="panel__head">
      {icon ? (
        <span className="panel__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <Heading id={id} tabIndex={-1}>
        {children}
      </Heading>
    </div>
  );
}
