import { Icon } from "../icons";

interface CaseSearchProps {
  value: string;
  onChange: (value: string) => void;
}

export function CaseSearch({ value, onChange }: CaseSearchProps) {
  return (
    <div className="input-with-icon">
      <Icon name="search" size={16} />
      <input
        type="search"
        placeholder="Filter by reference, place or customer ID"
        aria-label="Filter this list by reference, place or customer ID"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
