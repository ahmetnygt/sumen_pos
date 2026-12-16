let show = () => {};

export function showReadyNotice(data) {
  show(data);
}

export function bindReadyNotice(showNotice) {
  show = showNotice;
}
