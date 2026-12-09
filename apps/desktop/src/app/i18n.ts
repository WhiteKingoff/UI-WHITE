import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { useApp } from "./store";

const ru = {
  app: { tagline: "Редактор интерфейсов Minecraft" },
  start: {
    newProject: "Новый проект",
    openProject: "Открыть проект",
    recent: "Недавние проекты",
    emptyTitle: "Проектов пока нет",
    emptyText: "Создайте первый проект — меню, текстуры и сценарии будут храниться в одной папке.",
    remove: "Убрать из списка",
    pickTitle: "Выберите папку проекта",
    browserOnly: "Выбор папки доступен только в приложении",
  },
  newProject: {
    title: "Новый проект",
    description: "Проект — обычная папка: её удобно бэкапить и хранить в git.",
    name: "Название",
    namePlaceholder: "Например: Daily Gifts",
    namespace: "Namespace ресурспака",
    namespaceHint: "Латиница в нижнем регистре, цифры, _ - .",
    namespaceError: "Только a–z, 0–9, _ - .",
    mcVersion: "Версия Minecraft",
    targets: "Куда экспортируем",
    targetsHint: "Можно изменить позже в настройках проекта",
    location: "Расположение",
    browse: "Обзор…",
    create: "Создать",
    cancel: "Отмена",
  },
  modes: {
    textures: "Текстуры",
    icons: "Иконки",
    menus: "Меню",
    flows: "Сценарии",
    hud: "HUD",
  },
  workspace: {
    tools: "Инструменты",
    layers: "Слои",
    inspector: "Инспектор",
    soonTitle: "Раздел в разработке",
    soon: {
      textures: "Пиксельный редактор текстур появится на этапе 1.",
      icons: "Редактор иконок появится на этапе 1.",
      menus: "Холст меню со слотами появится на этапе 2.",
      flows: "Визуальные сценарии кликов появятся на этапе 2.",
      hud: "Редактор HUD появится на этапе 4.",
    },
    search: "Поиск и команды",
  },
  commands: {
    placeholder: "Введите команду…",
    empty: "Ничего не найдено",
    groupProject: "Проект",
    groupView: "Вид",
    groupSettings: "Настройки",
    closeProject: "Закрыть проект",
    goTo: "Перейти: {{mode}}",
    themeDark: "Тёмная тема",
    themeLight: "Светлая тема",
    themeSystem: "Тема как в системе",
    langRu: "Язык: Русский",
    langEn: "Язык: English",
  },
  time: { now: "только что", min: "{{n}} мин назад", hour: "{{n}} ч назад", day: "{{n}} дн назад" },
};

const en: typeof ru = {
  app: { tagline: "Minecraft interface editor" },
  start: {
    newProject: "New project",
    openProject: "Open project",
    recent: "Recent projects",
    emptyTitle: "No projects yet",
    emptyText: "Create your first project — menus, textures and flows live in one folder.",
    remove: "Remove from list",
    pickTitle: "Choose a project folder",
    browserOnly: "Folder picker is only available in the desktop app",
  },
  newProject: {
    title: "New project",
    description: "A project is a plain folder: easy to back up and keep in git.",
    name: "Name",
    namePlaceholder: "e.g. Daily Gifts",
    namespace: "Resource pack namespace",
    namespaceHint: "Lowercase latin letters, digits, _ - .",
    namespaceError: "Only a–z, 0–9, _ - .",
    mcVersion: "Minecraft version",
    targets: "Export targets",
    targetsHint: "You can change this later in project settings",
    location: "Location",
    browse: "Browse…",
    create: "Create",
    cancel: "Cancel",
  },
  modes: {
    textures: "Textures",
    icons: "Icons",
    menus: "Menus",
    flows: "Flows",
    hud: "HUD",
  },
  workspace: {
    tools: "Tools",
    layers: "Layers",
    inspector: "Inspector",
    soonTitle: "Under construction",
    soon: {
      textures: "The pixel texture editor arrives in stage 1.",
      icons: "The icon editor arrives in stage 1.",
      menus: "The slot-based menu canvas arrives in stage 2.",
      flows: "Visual click flows arrive in stage 2.",
      hud: "The HUD editor arrives in stage 4.",
    },
    search: "Search and commands",
  },
  commands: {
    placeholder: "Type a command…",
    empty: "Nothing found",
    groupProject: "Project",
    groupView: "View",
    groupSettings: "Settings",
    closeProject: "Close project",
    goTo: "Go to: {{mode}}",
    themeDark: "Dark theme",
    themeLight: "Light theme",
    themeSystem: "Match system theme",
    langRu: "Language: Русский",
    langEn: "Language: English",
  },
  time: { now: "just now", min: "{{n}} min ago", hour: "{{n}} h ago", day: "{{n}} d ago" },
};

void i18n.use(initReactI18next).init({
  resources: { ru: { translation: ru }, en: { translation: en } },
  lng: useApp.getState().locale,
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

useApp.subscribe((state, prev) => {
  if (state.locale !== prev.locale) void i18n.changeLanguage(state.locale);
});

export default i18n;
