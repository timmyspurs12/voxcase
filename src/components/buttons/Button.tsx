import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../icons";

type ButtonVariant = "primary" | "alt" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
  icon?: string;
  children: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  icon,
  children,
  className,
  ...rest
}: ButtonProps) {
  const cls = `btn ${variant === "alt" ? "alt" : ""} ${variant === "danger" ? "danger" : ""} ${size === "sm" ? "sm" : ""} ${className ?? ""}`.trim();
  return (
    <button type="button" className={cls} {...rest}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
}

interface ButtonLinkProps {
  to: string;
  variant?: ButtonVariant;
  size?: "md" | "sm";
  icon?: string;
  children: ReactNode;
  className?: string;
}

export function ButtonLink({ to, variant = "primary", size = "md", icon, children, className }: ButtonLinkProps) {
  const cls = `btn ${variant === "alt" ? "alt" : ""} ${variant === "danger" ? "danger" : ""} ${size === "sm" ? "sm" : ""} ${className ?? ""}`.trim();
  return (
    <Link to={to} className={cls}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </Link>
  );
}
