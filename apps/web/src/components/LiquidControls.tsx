import type { ButtonHTMLAttributes, ComponentProps, KeyboardEvent, ReactNode } from "react";
import { createContext, useContext, useRef, useState, useSyncExternalStore } from "react";
import { Switch, type SwitchProps } from "@/components/liquid-glass/controls/Switch";
import {
  GlassActionButton,
  type GlassActionSweep,
} from "@/components/liquid-glass/glass-action-button";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
  type GlassButtonGroupItemProps,
} from "@/components/liquid-glass/glass-button-group";
import { GlassCard, type GlassCardProps } from "@/components/liquid-glass/glass-card";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import type { GlassOptics } from "@/components/liquid-glass/glass-layer";
import {
  type GlassTabOption,
  GlassTabs,
  type GlassTabsProps,
} from "@/components/liquid-glass/glass-tabs";
import { useSolidSurfaces } from "@/lib/solidSurfaces";
import { resolvedActionColor } from "@/lib/actionColor";

function subscribeTheme(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", onStoreChange);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", onStoreChange);
  };
}

function themeKey(): string {
  if (typeof document === "undefined" || typeof window === "undefined") return "light";
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "light" || explicit === "dark") return explicit;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// The kit's default field optics throw a heavy drop shadow on the stone ground.
// Inputs keep the glass rim and highlight but sit lighter in the page.
const QUIET_INPUT_OPTICS: GlassOptics = {
  shadow: 0.5,
  shadowSoftness: 2.2,
  shadowOffset: 0.8,
  reflection: 0.2,
  rim: 0.65,
  inner: 0.2,
};

export type LiquidButtonVariant = "primary" | "quiet" | "surface" | "danger";

export interface LiquidButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "onClick"> {
  variant?: LiquidButtonVariant;
  size?: "md" | "lg";
  icon?: ReactNode;
  iconPosition?: "start" | "end";
  iconOnly?: boolean;
  pull?: boolean;
  onClick?: () => unknown;
  className?: string;
  solidClassName?: string;
}

export function LiquidButton({
  variant = "primary",
  size = "md",
  icon,
  iconPosition = "start",
  iconOnly = false,
  pull = true,
  onClick,
  className = "",
  solidClassName = "",
  type = "button",
  children,
  ...rest
}: LiquidButtonProps) {
  const solid = useSolidSurfaces();
  const cssVariantClass =
    variant === "primary"
      ? "button--primary"
      : variant === "danger"
        ? "button--danger"
        : variant === "quiet"
          ? "button--quiet"
          : "";
  // Secondary glass buttons stay matching CSS glass pills. The WebGL lens adds a
  // silver bevel to light tints that reads as old glossy chrome rather than quiet glass.
  if (solid || variant !== "primary") {
    return (
      <button
        {...rest}
        type={type}
        onClick={onClick}
        className={`button ${cssVariantClass} liquid-button--plain liquid-button--size-${size} ${iconOnly ? "liquid-solid-icon-button" : ""} ${className} ${solid ? solidClassName : ""}`.trim()}
      >
        {icon && iconPosition === "start" ? (
          <span className="liquid-button__icon">{icon}</span>
        ) : null}
        {children}
        {icon && iconPosition !== "start" ? (
          <span className="liquid-button__icon">{icon}</span>
        ) : null}
      </button>
    );
  }

  const variantClass = `liquid-button--${variant}`;
  return (
    <GlassButton
      {...rest}
      type={type}
      onClick={onClick ? () => onClick() : undefined}
      className={`liquid-button ${variantClass}${iconOnly ? ` liquid-button--icon liquid-button--icon-${size}` : ""} ${className}`.trim()}
      material="tinted"
      size={size}
      icon={icon}
      iconPosition={iconPosition}
      pull={pull}
    >
      {children}
    </GlassButton>
  );
}

export interface LiquidActionButtonProps {
  children: ReactNode;
  onAction: () => unknown;
  onActionError?: (error: unknown) => void;
  pendingLabel?: ReactNode;
  successLabel?: ReactNode;
  errorLabel?: ReactNode;
  resetAfter?: number;
  resetKey?: unknown;
  icon?: ReactNode;
  size?: "md" | "lg";
  className?: string;
  solidClassName?: string;
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
  sweep?: boolean | GlassActionSweep;
}

function SolidActionButton({
  children,
  onAction,
  onActionError,
  pendingLabel,
  successLabel,
  errorLabel,
  icon,
  size = "md",
  className = "",
  solidClassName = "",
  disabled = false,
  type = "button",
  sweep,
}: LiquidActionButtonProps) {
  const [state, setState] = useState<"idle" | "pending" | "success" | "failed">("idle");

  async function run() {
    if (disabled || state === "pending") return;
    setState("pending");
    try {
      await Promise.resolve(onAction());
      if (sweep && typeof sweep === "object" && sweep.change) await Promise.resolve(sweep.change());
      setState("success");
    } catch (error) {
      setState("failed");
      onActionError?.(error);
    }
  }

  const label =
    state === "pending"
      ? (pendingLabel ?? children)
      : state === "success"
        ? (successLabel ?? children)
        : state === "failed"
          ? (errorLabel ?? children)
          : children;

  return (
    <button
      type={type}
      className={`button button--primary liquid-button--plain liquid-button--size-${size} ${className} ${solidClassName}`.trim()}
      disabled={disabled || state === "pending"}
      onClick={() => void run()}
    >
      {icon ? <span className="liquid-button__icon">{icon}</span> : null}
      <span>{label}</span>
    </button>
  );
}

export function LiquidActionButton(props: LiquidActionButtonProps) {
  const solid = useSolidSurfaces();
  if (solid) return <SolidActionButton {...props} />;
  const { className = "", solidClassName: _solidClassName, ...rest } = props;
  return (
    <GlassActionButton
      {...rest}
      className={`liquid-button liquid-button--primary ${className}`.trim()}
      material="tinted"
    />
  );
}

function SolidTabs<T extends string>({
  options,
  value,
  onValueChange,
  orientation,
  size,
  className,
  solidClassName,
  ariaLabel,
}: {
  options: readonly GlassTabOption<T>[];
  value: T | null;
  onValueChange: (value: T) => void;
  orientation: "horizontal" | "vertical";
  size: "sm" | "md" | "lg";
  className: string;
  solidClassName: string;
  ariaLabel: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (index: number, step: number) => {
    const nextIndex = (index + step + options.length) % options.length;
    const next = options[nextIndex];
    if (!next) return;
    onValueChange(next.value);
    refs.current[nextIndex]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const previousKey = orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
    const nextKey = orientation === "vertical" ? "ArrowDown" : "ArrowRight";
    if (event.key === previousKey) {
      event.preventDefault();
      move(index, -1);
    } else if (event.key === nextKey) {
      event.preventDefault();
      move(index, 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      move(index, -index);
    } else if (event.key === "End") {
      event.preventDefault();
      move(index, options.length - 1 - index);
    }
  };
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-orientation={orientation}
      className={`liquid-tabs liquid-tabs--solid liquid-tabs--${size} ${orientation === "vertical" ? "is-vertical" : ""} ${className} ${solidClassName}`.trim()}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          // biome-ignore lint/a11y/useSemanticElements: roving radio buttons match the vendored segmented control roles and keyboard model.
          <button
            key={option.value}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className={`liquid-tab-option${selected ? " is-selected" : ""}`}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {option.icon ? <span className="liquid-tab-option__icon">{option.icon}</span> : null}
            {option.label !== undefined && option.label !== null && option.label !== "" ? (
              <span>{option.label}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export type LiquidTabsProps<T extends string> = Omit<
  GlassTabsProps<T>,
  "className" | "highlightClassName"
> & {
  className?: string;
  solidClassName?: string;
};

export function LiquidTabs<T extends string>({
  options,
  value,
  onValueChange,
  orientation = "horizontal",
  name,
  size = "md",
  className = "",
  solidClassName = "",
  ...rest
}: LiquidTabsProps<T>) {
  const solid = useSolidSurfaces();
  const theme = useSyncExternalStore(subscribeTheme, themeKey, () => "light");
  const ariaLabel = rest["aria-label"];
  if (solid) {
    return (
      <SolidTabs
        ariaLabel={ariaLabel}
        className={className}
        onValueChange={onValueChange}
        options={options}
        orientation={orientation}
        size={size}
        solidClassName={solidClassName}
        value={value}
      />
    );
  }
  return (
    <GlassTabs
      key={theme}
      {...rest}
      aria-label={ariaLabel}
      options={options}
      value={value}
      onValueChange={onValueChange}
      orientation={orientation}
      name={name}
      size={size}
      highlightClassName="liquid-tabs__highlight"
      className={`liquid-tabs ${className}`.trim()}
    />
  );
}

export interface LiquidCardProps extends GlassCardProps {
  solidClassName?: string;
}

export function LiquidCard({
  material,
  tint,
  blur,
  live,
  optics,
  className = "",
  solidClassName = "",
  children,
  ...rest
}: LiquidCardProps) {
  const solid = useSolidSurfaces();
  if (solid) {
    return (
      <div
        className={`liquid-card liquid-card--solid ${className} ${solidClassName}`.trim()}
        {...rest}
      >
        {children}
      </div>
    );
  }
  return (
    <GlassCard
      {...rest}
      className={`liquid-card ${className}`.trim()}
      material={material}
      tint={tint}
      blur={blur}
      live={live}
      optics={optics}
    >
      {children}
    </GlassCard>
  );
}

export interface LiquidSwitchProps extends Omit<SwitchProps, "className"> {
  className?: string;
  solidClassName?: string;
  color?: string;
}

export function LiquidSwitch({
  className = "",
  solidClassName = "",
  checked = false,
  onChange,
  label = "Notifications",
  description,
  name,
  disabled = false,
  size = "md",
  labelSide = "right",
  color = resolvedActionColor(),
  ...rest
}: LiquidSwitchProps) {
  const solid = useSolidSurfaces();
  if (solid) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={`liquid-switch-solid ${className} ${solidClassName}`.trim()}
        onClick={() => onChange?.(!checked)}
      >
        <span className="liquid-switch-solid__track" aria-hidden="true">
          <span className="liquid-switch-solid__thumb" />
        </span>
        <span className="liquid-switch-solid__copy">
          <span>{label}</span>
          {description ? <span>{description}</span> : null}
        </span>
      </button>
    );
  }
  return (
    <div className={className || undefined}>
      <Switch
        {...rest}
        checked={checked}
        onChange={onChange}
        label={label}
        description={description}
        name={name}
        disabled={disabled}
        size={size}
        labelSide={labelSide}
        color={color}
      />
    </div>
  );
}

const SolidButtonGroupContext = createContext(false);

export interface LiquidButtonGroupProps {
  children: ReactNode;
  "aria-label": string;
  className?: string;
  solidClassName?: string;
  size?: "sm" | "md" | "lg";
  tone?: "shell" | "surface" | "clear";
  material?: "clear" | "tinted";
  tint?: number;
  blur?: number;
  disabled?: boolean;
}

export function LiquidButtonGroup({
  children,
  "aria-label": ariaLabel,
  className = "",
  solidClassName = "",
  size = "md",
  tone = "surface",
  material,
  tint,
  blur,
  disabled,
}: LiquidButtonGroupProps) {
  const solid = useSolidSurfaces();
  const resolvedMaterial = material ?? (tone === "clear" ? "clear" : "tinted");
  if (solid) {
    return (
      <div
        role="toolbar"
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        className={`liquid-button-group liquid-button-group--solid liquid-button-group--${tone} ${solidClassName}`.trim()}
      >
        <SolidButtonGroupContext.Provider value>{children}</SolidButtonGroupContext.Provider>
      </div>
    );
  }
  return (
    <GlassButtonGroup
      aria-label={ariaLabel}
      className={`liquid-button-group liquid-button-group--${tone} ${className}`.trim()}
      size={size}
      material={resolvedMaterial}
      tint={tint}
      blur={blur}
      disabled={disabled}
    >
      {children}
    </GlassButtonGroup>
  );
}

export interface LiquidButtonGroupItemProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">,
    Pick<GlassButtonGroupItemProps, "asChild"> {
  reveal?: string;
  className?: string;
}

export function LiquidButtonGroupItem({
  reveal,
  className = "",
  type = "button",
  children,
  ...rest
}: LiquidButtonGroupItemProps) {
  const solid = useContext(SolidButtonGroupContext);
  if (solid) {
    const { "aria-label": ariaLabel, ...buttonRest } = rest;
    return (
      <button
        {...buttonRest}
        type={type}
        aria-label={ariaLabel ?? reveal}
        className={`button button--quiet button--compact ${className}`.trim()}
      >
        {children}
      </button>
    );
  }
  return (
    <GlassButtonGroupItem {...rest} type={type} reveal={reveal} className={className}>
      {children}
    </GlassButtonGroupItem>
  );
}

export interface LiquidInputProps
  extends Omit<
    ComponentProps<"input">,
    "value" | "defaultValue" | "onChange" | "size" | "className"
  > {
  value: string;
  onValueChange: (value: string) => void;
  size?: "md" | "lg";
  className?: string;
  inputClassName?: string;
  solidClassName?: string;
  start?: ReactNode;
  end?: ReactNode;
  clearable?: boolean;
  clearLabel?: string;
}

export function LiquidInput({
  value,
  onValueChange,
  size = "lg",
  className = "",
  inputClassName = "",
  solidClassName = "",
  start,
  end,
  clearable = true,
  clearLabel = "Clear field",
  ...rest
}: LiquidInputProps) {
  const solid = useSolidSurfaces();
  if (solid) {
    const disabled = Boolean(rest.disabled);
    return (
      <span className={`liquid-input liquid-input--solid ${className}`.trim()}>
        {start ? <span className="liquid-input__side">{start}</span> : null}
        <input
          {...rest}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          className={`${inputClassName} ${solidClassName}`.trim()}
        />
        {clearable && value && !disabled ? (
          <button
            type="button"
            className="liquid-input__clear"
            aria-label={clearLabel}
            onClick={() => onValueChange("")}
          >
            <span aria-hidden="true">×</span>
          </button>
        ) : null}
        {end ? <span className="liquid-input__side">{end}</span> : null}
      </span>
    );
  }
  return (
    <GlassInput
      {...rest}
      value={value}
      onValueChange={onValueChange}
      size={size}
      material="tinted"
      optics={QUIET_INPUT_OPTICS}
      className={`liquid-input w-full ${className}`.trim()}
      inputClassName={inputClassName}
      start={start}
      end={end}
      clearable={clearable}
      clearLabel={clearLabel}
    />
  );
}
