import { type ColorValue, Image } from 'nsh';

import alertIcon from '../assets/icons/alert.svg';
import checkIcon from '../assets/icons/check.svg';
import chevronDownIcon from '../assets/icons/chevron-down.svg';
import chevronRightIcon from '../assets/icons/chevron-right.svg';
import copyIcon from '../assets/icons/copy.svg';
import downloadIcon from '../assets/icons/download.svg';
import editIcon from '../assets/icons/edit.svg';
import fileIcon from '../assets/icons/file.svg';
import folderIcon from '../assets/icons/folder.svg';
import globeIcon from '../assets/icons/globe.svg';
import messageIcon from '../assets/icons/message.svg';
import moonIcon from '../assets/icons/moon.svg';
import moreIcon from '../assets/icons/more.svg';
import panelLeftIcon from '../assets/icons/panel-left.svg';
import panelRightIcon from '../assets/icons/panel-right.svg';
import playIcon from '../assets/icons/play.svg';
import plusIcon from '../assets/icons/plus.svg';
import refreshIcon from '../assets/icons/refresh.svg';
import searchIcon from '../assets/icons/search.svg';
import serverIcon from '../assets/icons/server.svg';
import settingsIcon from '../assets/icons/settings.svg';
import slidersIcon from '../assets/icons/sliders.svg';
import stopIcon from '../assets/icons/stop.svg';
import sunIcon from '../assets/icons/sun.svg';
import terminalIcon from '../assets/icons/terminal.svg';
import trashIcon from '../assets/icons/trash.svg';
import uploadIcon from '../assets/icons/upload.svg';
import wrenchIcon from '../assets/icons/wrench.svg';
import xIcon from '../assets/icons/x.svg';

export const ICONS = {
  alert: alertIcon,
  check: checkIcon,
  'chevron-down': chevronDownIcon,
  'chevron-right': chevronRightIcon,
  copy: copyIcon,
  download: downloadIcon,
  edit: editIcon,
  file: fileIcon,
  folder: folderIcon,
  globe: globeIcon,
  message: messageIcon,
  moon: moonIcon,
  more: moreIcon,
  'panel-left': panelLeftIcon,
  'panel-right': panelRightIcon,
  play: playIcon,
  plus: plusIcon,
  refresh: refreshIcon,
  search: searchIcon,
  server: serverIcon,
  settings: settingsIcon,
  sliders: slidersIcon,
  stop: stopIcon,
  sun: sunIcon,
  terminal: terminalIcon,
  trash: trashIcon,
  upload: uploadIcon,
  wrench: wrenchIcon,
  x: xIcon,
} as const;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
  size?: number;
  color?: ColorValue;
  class?: string;
}

export function Icon(props: IconProps) {
  const size = () => props.size ?? 15;
  return (
    <Image
      src={ICONS[props.name]}
      class={props.class}
      style={{
        width: size(),
        height: size(),
        ...(props.color ? { tintColor: props.color } : {}),
      }}
    />
  );
}
