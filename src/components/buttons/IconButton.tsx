import type { ButtonHTMLAttributes } from "react";
import { Icon } from "../icons";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  label: string;
}

export function IconButton({ icon, label, ...rest }: IconButtonProps) {
  return (
    <button type="button" className="icon-btn" data-tip={label} aria-label={label} {...rest}>
      <Icon name={icon} size={18} />
    </button>
  );
}
