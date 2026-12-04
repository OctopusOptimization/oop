import { Menu } from "@base-ui/react/menu";
import { colorModes, type ColorMode } from "./settings";

export function ColorModeMenu({ value, onChange, dockSide }: {
  value: ColorMode;
  onChange: (value: ColorMode) => void;
  dockSide?: "top" | "left" | "right";
}) {
  const current = colorModes.find(mode => mode.id === value) ?? colorModes[0];
  const Icon = current.icon;
  return <Menu.Root modal={false}>
    <Menu.Trigger aria-label="颜色模式" className={dockSide ? undefined : "quiet icon-only"}
      title={dockSide ? undefined : `颜色模式 · ${current.label}`}>
      <Icon size={dockSide ? 20 : 16} aria-hidden="true" />
      {dockSide && <span className="oop-dock-label" aria-hidden="true">颜色模式 · {current.label}</span>}
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner className="oop-dock-menu-positioner" side={dockSide ?? "bottom"} align={dockSide ? "center" : "end"}
        sideOffset={dockSide ? 14 : 6} collisionPadding={8} positionMethod="fixed">
        <Menu.Popup className="oop-dock-menu" aria-label="颜色模式">
          <Menu.RadioGroup value={value} onValueChange={(next: string) => {
            const mode = colorModes.find(item => item.id === next);
            if (mode) onChange(mode.id);
          }}>
            {colorModes.map(({ id, label, icon: ModeIcon }) => <Menu.RadioItem key={id} value={id} closeOnClick className="oop-dock-menu-item">
              <Menu.RadioItemIndicator className="oop-dock-menu-dot" aria-hidden="true" />
              <ModeIcon size={17} aria-hidden="true" />
              <span>{label}</span>
            </Menu.RadioItem>)}
          </Menu.RadioGroup>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>;
}
