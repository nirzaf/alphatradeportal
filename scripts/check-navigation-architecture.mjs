import { readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const productionRoots = [
  "buyers-frontend/src",
  "admin-frontend/src",
  "super-admin-frontend/src",
  "packages/shared/src",
];

const sourceExtensions = new Set([".js", ".jsx", ".ts", ".tsx"]);
const excludedFileNames = new Set(["vite-env.d.ts"]);
const excludedDirectories = new Set(["node_modules", "dist", "coverage", "test-results"]);
const excludedGeneratedFiles = new Set(["packages/shared/src/api/generated.ts"]);
const navigationOwnerFiles = new Set([
  "buyers-frontend/src/App.tsx",
  "buyers-frontend/src/components/catalog/CatalogView.tsx",
  "buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx",
  "super-admin-frontend/src/App.tsx",
]);
const mirroredStateNames = new Map([
  [
    "buyers-frontend/src/components/dashboard/buyer/BuyerDashboard.tsx",
    new Set(["section", "orderSearch"]),
  ],
  ["buyers-frontend/src/components/catalog/CatalogView.tsx", new Set(["filters"])],
  [
    "admin-frontend/src/components/dashboard/AdminDashboard.tsx",
    new Set([
      "section",
      "buyerSearch",
      "buyerStatus",
      "buyerPage",
      "orderSearch",
      "orderStatusFilter",
      "orderPage",
      "catalogSearch",
      "catalogCategory",
      "catalogStock",
      "catalogActivity",
      "catalogPage",
      "selectedProductId",
      "mediaAssetId",
      "reviewImageId",
      "reviewIntent",
    ]),
  ],
  [
    "super-admin-frontend/src/App.tsx",
    new Set([
      "section",
      "userPage",
      "orderPage",
      "auditPage",
      "feedbackId",
      "userFilters",
      "orderFilters",
      "auditFilters",
    ]),
  ],
]);
const adminDashboardPath = "admin-frontend/src/components/dashboard/AdminDashboard.tsx";
const notificationMenuPath = "packages/shared/src/components/common/NotificationMenu.tsx";
const routeFragments = [
  "section=",
  "view=buyer",
  "buyerSection=",
  "buyerOrder=",
  "orderSearch=",
  "productId=",
  "mediaAssetId=",
  "feedbackId=",
];

function scriptKindFor(filePath) {
  if (filePath.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (filePath.endsWith(".ts")) return ts.ScriptKind.TS;
  if (filePath.endsWith(".jsx")) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function normalizedRelative(root, filePath) {
  return relative(root, filePath).split("\\").join("/");
}

export function listProductionSourceFiles(root = repositoryRoot, roots = productionRoots) {
  const files = [];
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      if (entry.isDirectory()) {
        if (!excludedDirectories.has(entry.name) && entry.name !== "test") {
          visit(resolve(directory, entry.name));
        }
        continue;
      }
      const filePath = resolve(directory, entry.name);
      const relativePath = normalizedRelative(root, filePath);
      const extension = entry.name.slice(entry.name.lastIndexOf("."));
      if (
        sourceExtensions.has(extension) &&
        !excludedFileNames.has(entry.name) &&
        !excludedGeneratedFiles.has(relativePath) &&
        !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
      ) {
        files.push(filePath);
      }
    }
  }
  for (const rootPath of roots) visit(resolve(root, rootPath));
  return files.sort((left, right) => left.localeCompare(right));
}

function propertyChain(node) {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isPropertyAccessExpression(node)) {
    const parent = propertyChain(node.expression);
    return parent.length ? [...parent, node.name.text] : [];
  }
  if (ts.isElementAccessExpression(node) && node.argumentExpression) {
    const parent = propertyChain(node.expression);
    const argument = ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : null;
    return argument === null || !parent.length ? [] : [...parent, argument];
  }
  return [];
}

function callName(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return null;
}

function isFunctionLike(node) {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

function enclosingFunction(node) {
  let current = node.parent;
  while (current && !isFunctionLike(current)) current = current.parent;
  return current ?? null;
}

function functionName(node) {
  if (!node) return null;
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  if (node.parent && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
    return node.parent.name.text;
  }
  return null;
}

function firstBindingName(name) {
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isArrayBindingPattern(name)) {
    const first = name.elements[0];
    if (first && ts.isBindingElement(first)) return firstBindingName(first.name);
  }
  return null;
}

function nodeText(sourceFile, node) {
  return node.getText(sourceFile);
}

function diagnostic(ruleId, relativePath, sourceFile, node, message) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return {
    ruleId,
    path: relativePath,
    line: position.line + 1,
    column: position.character + 1,
    message,
  };
}

function isObjectPropertyNamed(property, name) {
  return (
    (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
    ((ts.isIdentifier(property.name) && property.name.text === name) ||
      (ts.isStringLiteral(property.name) && property.name.text === name))
  );
}

function hasReplaceProperty(node) {
  return (
    ts.isObjectLiteralExpression(node) &&
    node.properties.some((property) => isObjectPropertyNamed(property, "replace"))
  );
}

function isAllowedSuperCommitCall(node) {
  if (!ts.isIdentifier(node.arguments[0]) || node.arguments[0].text !== "params") return false;
  return hasReplaceProperty(node.arguments[1]);
}

function isNotificationMenuFile(relativePath) {
  return relativePath === notificationMenuPath;
}

function scanNativeHistory(sourceFile, relativePath, diagnostics) {
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const chain = propertyChain(node.expression);
      const last = chain.at(-1);
      // The pre-React support bootstrap only removes a one-time credential
      // fragment (or retains a non-secret failure marker when storage is blocked).
      // It cannot change a route, query, or history length.
      const supportFragmentScrub =
        relativePath === "packages/shared/src/auth/support-session.ts" &&
        chain.join(".") === "window.history.replaceState" &&
        node.arguments.length === 3 &&
        node.arguments[0].kind === ts.SyntaxKind.NullKeyword &&
        ts.isStringLiteral(node.arguments[1]) &&
        node.arguments[1].text === "" &&
        [
          "window.location.pathname + window.location.search",
          'window.location.pathname + window.location.search + "#support=unavailable"',
        ].includes(node.arguments[2].getText(sourceFile));
      if (
        (last === "pushState" || last === "replaceState") &&
        chain.includes("history") &&
        !supportFragmentScrub
      ) {
        diagnostics.push(
          diagnostic(
            "NAV-ARCH-001",
            relativePath,
            sourceFile,
            node,
            "use React Router navigation instead of native History APIs",
          ),
        );
      }
    }
    if (ts.isNewExpression(node) && callName(node.expression) === "PopStateEvent") {
      diagnostics.push(
        diagnostic(
          "NAV-ARCH-002",
          relativePath,
          sourceFile,
          node,
          "do not construct synthetic PopStateEvent instances in production",
        ),
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function scanNotificationMenu(sourceFile, relativePath, diagnostics) {
  let hasDestinationType = false;
  let hasRequiredNavigate = false;
  function visit(node) {
    if (ts.isTypeAliasDeclaration(node)) {
      if (
        node.name.text === "NotificationDestination" &&
        node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
      ) {
        hasDestinationType = true;
      }
      if (node.name.text === "Props" && ts.isTypeLiteralNode(node.type)) {
        const property = node.type.members.find(
          (member) =>
            ts.isPropertySignature(member) &&
            ((ts.isIdentifier(member.name) && member.name.text === "onNavigate") ||
              (ts.isStringLiteral(member.name) && member.name.text === "onNavigate")),
        );
        if (property && !property.questionToken) hasRequiredNavigate = true;
        if (property?.questionToken) {
          diagnostics.push(
            diagnostic(
              "NAV-ARCH-003",
              relativePath,
              sourceFile,
              property,
              "NotificationMenu onNavigate must be required",
            ),
          );
        }
      }
    }
    if (ts.isStringLiteralLike(node)) {
      for (const fragment of routeFragments) {
        if (node.text.includes(fragment)) {
          diagnostics.push(
            diagnostic(
              "NAV-ARCH-003",
              relativePath,
              sourceFile,
              node,
              `NotificationMenu contains portal route fragment ${fragment}`,
            ),
          );
        }
      }
    }
    if (ts.isIfStatement(node) && node.expression.getText(sourceFile).trim() === "onNavigate") {
      diagnostics.push(
        diagnostic(
          "NAV-ARCH-003",
          relativePath,
          sourceFile,
          node,
          "NotificationMenu must not use an optional fallback navigation branch",
        ),
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  if (!hasDestinationType) {
    diagnostics.push(
      diagnostic(
        "NAV-ARCH-003",
        relativePath,
        sourceFile,
        sourceFile,
        "NotificationDestination export is required",
      ),
    );
  }
  if (!hasRequiredNavigate) {
    diagnostics.push(
      diagnostic(
        "NAV-ARCH-003",
        relativePath,
        sourceFile,
        sourceFile,
        "required NotificationMenu onNavigate prop is missing",
      ),
    );
  }
}

function scanMirroredState(sourceFile, relativePath, diagnostics) {
  const names = mirroredStateNames.get(relativePath);
  if (!names) return;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const initializer = node.initializer;
      const isUseState =
        ts.isCallExpression(initializer) &&
        (callName(initializer.expression) === "useState" ||
          propertyChain(initializer.expression).at(-1) === "useState");
      if (isUseState) {
        const name = firstBindingName(node.name);
        if (name && names.has(name)) {
          diagnostics.push(
            diagnostic(
              "NAV-ARCH-004",
              relativePath,
              sourceFile,
              node,
              `${name} is URL-owned and must not be mirrored with useState`,
            ),
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function scanSearchParamSetters(sourceFile, relativePath, diagnostics) {
  if (!navigationOwnerFiles.has(relativePath)) return;
  function visit(node) {
    if (ts.isCallExpression(node) && callName(node.expression) === "setSearchParams") {
      const first = node.arguments[0];
      if (ts.isArrowFunction(first) || ts.isFunctionExpression(first)) {
        ts.forEachChild(node, visit);
        return;
      }
      const allowedSuperCommit =
        relativePath === "super-admin-frontend/src/App.tsx" &&
        functionName(enclosingFunction(node)) === "commitNavigation" &&
        isAllowedSuperCommitCall(node);
      if (!allowedSuperCommit) {
        diagnostics.push(
          diagnostic(
            "NAV-ARCH-004",
            relativePath,
            sourceFile,
            node,
            "preserving query updates must use a functional setSearchParams updater",
          ),
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function scanAdminQueryParsing(sourceFile, relativePath, diagnostics) {
  if (relativePath !== adminDashboardPath) return;
  let hasReadAdminQuery = false;
  let reactiveRead = false;
  const sourceText = sourceFile.text;
  function visit(node) {
    if (ts.isCallExpression(node) && callName(node.expression) === "readAdminQuery") {
      hasReadAdminQuery = true;
      let current = node.parent;
      let insideEmptyMemo = false;
      while (current && !ts.isSourceFile(current)) {
        if (
          ts.isCallExpression(current) &&
          callName(current.expression) === "useMemo" &&
          ts.isArrayLiteralExpression(current.arguments[1]) &&
          current.arguments[1].elements.length === 0
        ) {
          insideEmptyMemo = true;
        }
        current = current.parent;
      }
      if (insideEmptyMemo) {
        diagnostics.push(
          diagnostic(
            "NAV-ARCH-005",
            relativePath,
            sourceFile,
            node,
            "readAdminQuery must not be memoized with empty dependencies",
          ),
        );
      }
      if (
        node.arguments.some((argument) =>
          nodeText(sourceFile, argument).includes("location.search"),
        ) ||
        sourceText.includes("location.search")
      ) {
        reactiveRead = true;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  if (hasReadAdminQuery && !reactiveRead) {
    diagnostics.push(
      diagnostic(
        "NAV-ARCH-005",
        relativePath,
        sourceFile,
        sourceFile,
        "Admin readAdminQuery must depend on location.search",
      ),
    );
  }
}

function extractSetSection(node) {
  let section = null;
  function visit(current) {
    if (
      ts.isCallExpression(current) &&
      callName(current.expression) === "setSection" &&
      current.arguments.length === 1 &&
      ts.isStringLiteralLike(current.arguments[0])
    ) {
      section = current.arguments[0].text;
    }
    ts.forEachChild(current, visit);
  }
  visit(node);
  return section;
}

function extractPreloadSection(node) {
  let section = null;
  function visit(current) {
    if (ts.isCallExpression(current)) {
      const chain = propertyChain(current.expression);
      if (chain[0] === "adminSectionPreload" && chain.length === 2) section = chain[1];
    }
    ts.forEachChild(current, visit);
  }
  visit(node);
  return section;
}

function jsxTagName(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.getText();
  return null;
}

function jsxAttributeInitializer(element, name) {
  const attribute = element.attributes.properties.find(
    (property) => ts.isJsxAttribute(property) && property.name.text === name,
  );
  return attribute?.initializer && ts.isJsxExpression(attribute.initializer)
    ? attribute.initializer.expression
    : null;
}

function isAdminSidebarButton(node) {
  if (!(ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node))) return false;
  const tag = ts.isJsxElement(node) ? node.openingElement : node;
  if (jsxTagName(tag.tagName) !== "button") return false;
  let parent = node.parent;
  while (parent) {
    if (ts.isJsxElement(parent)) {
      const parentTag = jsxTagName(parent.openingElement.tagName);
      if (parentTag === "aside") return true;
    }
    parent = parent.parent;
  }
  return false;
}

function scanSidebarPreloads(sourceFile, relativePath, diagnostics) {
  if (relativePath !== adminDashboardPath) return;
  function visit(node) {
    if (isAdminSidebarButton(node)) {
      const element = ts.isJsxElement(node) ? node.openingElement : node;
      const onClick = jsxAttributeInitializer(element, "onClick");
      const section = onClick ? extractSetSection(onClick) : null;
      if (section) {
        for (const eventName of ["onMouseEnter", "onFocus"]) {
          const event = jsxAttributeInitializer(element, eventName);
          const preload = event ? extractPreloadSection(event) : null;
          if (preload !== section) {
            diagnostics.push(
              diagnostic(
                "NAV-ARCH-006",
                relativePath,
                sourceFile,
                element,
                `${eventName} must preload ${section}, received ${preload ?? "none"}`,
              ),
            );
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

export function scanNavigationSource({ source, filePath }) {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(filePath),
  );
  const relativePath = filePath.split("\\").join("/");
  const diagnostics = [];
  scanNativeHistory(sourceFile, relativePath, diagnostics);
  if (isNotificationMenuFile(relativePath))
    scanNotificationMenu(sourceFile, relativePath, diagnostics);
  scanMirroredState(sourceFile, relativePath, diagnostics);
  scanSearchParamSetters(sourceFile, relativePath, diagnostics);
  scanAdminQueryParsing(sourceFile, relativePath, diagnostics);
  scanSidebarPreloads(sourceFile, relativePath, diagnostics);
  return diagnostics;
}

export function scanNavigationArchitecture({
  root = repositoryRoot,
  roots = productionRoots,
} = {}) {
  const diagnostics = [];
  for (const filePath of listProductionSourceFiles(root, roots)) {
    const relativePath = normalizedRelative(root, filePath);
    diagnostics.push(
      ...scanNavigationSource({
        source: readFileSync(filePath, "utf8"),
        filePath: relativePath,
      }),
    );
  }
  return diagnostics.sort(
    (left, right) =>
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.column - right.column ||
      left.ruleId.localeCompare(right.ruleId),
  );
}

export function formatDiagnostics(diagnostics) {
  return diagnostics
    .map(
      ({ ruleId, path, line, column, message }) => `${ruleId} ${path}:${line}:${column} ${message}`,
    )
    .join("\n");
}

export function main() {
  const diagnostics = scanNavigationArchitecture();
  if (diagnostics.length > 0) {
    console.error(formatDiagnostics(diagnostics));
    process.exitCode = 1;
    return;
  }
  console.log("Navigation architecture checks passed.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
