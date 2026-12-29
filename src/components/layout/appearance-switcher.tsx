import { useState } from 'react';
import { Check, Moon, Palette, Sun } from 'lucide-react';
import { setUiAppearance, setUiTheme, useBench } from '../../stores/workbench';
import { getUiTheme, uiThemes } from '../../themes/registry';
import { Button } from '../ui/button';
import { Dialog, DialogBody } from '../ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';

export function AppearanceSwitcher() {
  const theme = useBench((s) => s.theme);
  const uiTheme = useBench((s) => s.uiTheme);
  const [open, setOpen] = useState(false);
  const active = getUiTheme(uiTheme);

  return (
    <>
      <Button
        variant="toolbar"
        size="xs"
        aria-label="选择界面主题"
        title={'界面设计主题：' + active.label}
        onClick={() => setOpen(true)}
      >
        <Palette aria-hidden="true" />
        <span className="sf-theme-btn-label">{active.label.split(' ')[0]}</span>
      </Button>
      <Button
        variant="toolbar"
        size="icon-xs"
        aria-label="切换主题"
        title={theme === 'light' ? '切换深色模式' : '切换浅色模式'}
        onClick={() => setUiAppearance(theme === 'dark' ? 'light' : 'dark')}
      >
        {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
      </Button>
      {open && (
        <Dialog title="外观与界面主题" size="compact" onClose={() => setOpen(false)}>
          <DialogBody className="sf-theme-picker">
            <div className="sf-theme-mode-row">
              <span className="text-muted-foreground">明暗模式</span>
              <ToggleGroup variant="segment" aria-label="明暗模式">
                <ToggleGroupItem active={theme === 'light'} onClick={() => setUiAppearance('light')}>
                  <Sun aria-hidden="true" />
                  浅色
                </ToggleGroupItem>
                <ToggleGroupItem active={theme === 'dark'} onClick={() => setUiAppearance('dark')}>
                  <Moon aria-hidden="true" />
                  深色
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div className="sf-theme-grid" role="radiogroup" aria-label="界面设计系统">
              {uiThemes.map((item) => {
                const selected = item.id === active.id;
                const swatches = item.preview[theme];
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-theme-option={item.id}
                    className="sf-theme-option"
                    onClick={() => setUiTheme(item.id)}
                  >
                    <span className="sf-theme-swatches" aria-hidden="true">
                      {swatches.map((hex, i) => (
                        <i key={i} style={{ backgroundColor: hex }} />
                      ))}
                    </span>
                    <span className="sf-theme-meta">
                      <strong>{item.label}</strong>
                      <small className="text-muted-foreground">{item.description}</small>
                    </span>
                    {selected && <Check className="sf-theme-check" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </DialogBody>
        </Dialog>
      )}
    </>
  );
}
