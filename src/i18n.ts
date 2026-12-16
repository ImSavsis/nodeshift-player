import { pref } from "./core";

export const isEn = () => pref("lang", 1) === 0;

export function t(ru: string, en: string): string {
  return isEn() ? en : ru;
}

const sectionMap: Record<string, string> = {
  Общее: "General",
  Вид: "Appearance",
  Плеер: "Player",
  "Мини плеер": "Mini Player",
  Оверлей: "Overlay",
  Кастом: "Custom",
  Мастерская: "Workshop",
  Интеграции: "Integrations",
  Хранилище: "Storage",
  Прокси: "Proxy",
  Приватность: "Privacy",
  Безопасность: "Security",
};

export function sectionTitle(name: string): string {
  return isEn() ? (sectionMap[name] ?? name) : name;
}

const serviceMap: Record<string, string> = {
  "Яндекс Музыка": "Yandex Music",
  "VK Музыка": "VK Music",
  "На устройстве": "On device",
  "Все источники": "All sources",
};

export function serviceTitle(name: string): string {
  return isEn() ? (serviceMap[name] ?? name) : name;
}

const modalMap: Record<string, string> = {
  "Выберите юзернейм": "Choose your username",
  "Код восстановления": "Recovery code",
  "Условия использования": "Terms of Use",
  Конфиденциальность: "Privacy Policy",
  "В плейлист": "Add to playlist",
  "Новый плейлист": "New playlist",
  "Удалить плейлист": "Delete playlist",
  "Мой вкус": "My taste",
  Выйти: "Sign out",
  Пароль: "Password",
  Почта: "Email",
  "Добавить друга": "Add friend",
  "Создать комнату": "Create room",
  "Опубликовать палитру": "Publish palette",
  "Ссылка на фон": "Background URL",
};

export function modalTitle(name: string): string {
  return isEn() ? (modalMap[name] ?? name) : name;
}
