function sanitizePath(path: string): string {
  const [withoutQuery = "/"] = (path || "/").split("?");
  const [withoutHash = "/"] = withoutQuery.split("#");
  return withoutHash || "/";
}

export function isRouteActive(currentPath: string, routeHref: string): boolean {
  const cleanPath = sanitizePath(currentPath);

  if (routeHref === "/") {
    return cleanPath === "/";
  }

  if (routeHref === "/despesas" && (cleanPath === "/escanear" || cleanPath.startsWith("/escanear/"))) {
    return true;
  }

  return cleanPath === routeHref || cleanPath.startsWith(`${routeHref}/`);
}

export function isExpenseFormRoute(pathname: string): boolean {
  const cleanPath = sanitizePath(pathname);
  return (
    cleanPath === "/despesas/nova" ||
    cleanPath === "/escanear" ||
    cleanPath.startsWith("/escanear/") ||
    (cleanPath.startsWith("/despesas/") && cleanPath !== "/despesas")
  );
}

export function isEditExpenseRoute(pathname: string): boolean {
  const cleanPath = sanitizePath(pathname);
  return (
    isExpenseFormRoute(cleanPath) &&
    cleanPath !== "/despesas/nova" &&
    cleanPath !== "/escanear" &&
    !cleanPath.startsWith("/escanear/")
  );
}

export function isWarrantyFormRoute(pathname: string): boolean {
  const cleanPath = sanitizePath(pathname);
  return cleanPath.startsWith("/garantias/") && cleanPath !== "/garantias";
}

export function getMobileHeaderTitle(pathname: string): string {
  const cleanPath = sanitizePath(pathname);

  if (cleanPath === "/escanear" || cleanPath.startsWith("/escanear/")) {
    return "Escanear documento";
  }
  if (cleanPath === "/despesas/nova") {
    return "Lançar despesa";
  }
  if (isEditExpenseRoute(cleanPath)) {
    return "Editar despesa";
  }
  if (cleanPath === "/despesas" || cleanPath.startsWith("/despesas/")) {
    return "Despesas";
  }
  if (cleanPath === "/garantias/nova") {
    return "Adicionar nota";
  }
  if (isWarrantyFormRoute(cleanPath)) {
    return "Editar nota";
  }
  if (cleanPath === "/garantias") {
    return "Garantias";
  }
  if (cleanPath === "/importar" || cleanPath.startsWith("/importar/")) {
    return "Importar extrato";
  }
  if (cleanPath === "/mes" || cleanPath.startsWith("/mes/")) {
    return "Fechamento";
  }
  if (cleanPath === "/tipos" || cleanPath.startsWith("/tipos/")) {
    return "Tipos e formas";
  }
  if (cleanPath === "/familia" || cleanPath.startsWith("/familia/")) {
    return "Família";
  }
  if (cleanPath === "/avisos") {
    return "Avisos";
  }
  if (cleanPath === "/conta" || cleanPath.startsWith("/conta/")) {
    return "Minha conta";
  }

  return "Contas da Casa";
}
