import { definePartnerCopy } from "./define-copy";

export const purchaseHistoryCopy = definePartnerCopy(
  {
    products: "Мои товары", history: "История заказов", search: "Номер заказа, модель, SKU или название",
    from: "С даты", to: "По дату", reset: "Сбросить", documents: "Документы", object: "Объект",
    back: "К заказам", historical: "В заказе", current: "Сейчас", vat: "НДС", submittedVat: "НДС при оформлении",
    available: "В наличии", inactive: "Нет в каталоге", missing_price: "Цена уточняется",
    temporarily_unavailable: "Нет в наличии", requires_review: "Нужно уточнить", missing: "Состав пока не получен из 1С",
    all: "Повторить весь заказ", one: "Повторить", selected: "Повторить выбранные", choose: "Выбрать",
    recent: "Недавние", frequent: "Часто покупаемые", name: "По названию", sort: "Сортировка",
    orders: "Заказов", quantity: "Единиц", last: "Последняя покупка", target: "Куда добавить",
    attention: "Требуют внимания", omitted: "Не добавлено", close: "Закрыть", retry: "Обновить данные",
    changed: "Цена, наличие или корзина изменились. Проверьте данные перед добавлением.",
    maxLines: "За одно добавление можно выбрать до 200 позиций.",
    tooMany: "Уменьшите количество товара в выбранной корзине.", select: "Отметить товар", archived: "Ранее приобретённые товары вне каталога",
  },
  {
    products: "Produsele mele", history: "Istoricul comenzilor", search: "Număr comandă, model, cod sau denumire",
    from: "De la data", to: "Până la data", reset: "Resetează", documents: "Documente", object: "Proiect",
    back: "La comenzi", historical: "În comandă", current: "Acum", vat: "TVA", submittedVat: "TVA la plasare",
    available: "În stoc", inactive: "Nu mai este în catalog", missing_price: "Preț în curs de confirmare",
    temporarily_unavailable: "Stoc epuizat", requires_review: "Necesită verificare", missing: "Articolele nu au fost încă primite din 1C",
    all: "Repetă comanda", one: "Cumpără din nou", selected: "Repetă selecția", choose: "Selectează",
    recent: "Recente", frequent: "Cumpărate frecvent", name: "După denumire", sort: "Sortare",
    orders: "Comenzi", quantity: "Unități", last: "Ultima achiziție", target: "Coș de destinație",
    attention: "Necesită atenție", omitted: "Neadăugate", close: "Închide", retry: "Actualizează datele",
    changed: "Prețul, stocul sau coșul s-a schimbat. Verifică datele înainte de adăugare.",
    maxLines: "Selectează cel mult 200 de poziții pentru o singură adăugare.",
    tooMany: "Redu cantitatea produsului în coșul selectat.", select: "Selectează produsul", archived: "Produse cumpărate care nu mai sunt în catalog",
  },
);
