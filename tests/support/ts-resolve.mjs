// Resolve hook for tests of modules that import their neighbours without an
// extension (`./steps`, as Astro and Vite allow): try the specifier as written,
// then with `.ts` (also when a folder of that name sits beside the file). Registered by a test before it imports such a module.
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    const missing = err?.code === 'ERR_MODULE_NOT_FOUND' || err?.code === 'ERR_UNSUPPORTED_DIR_IMPORT';
    if (missing && /^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
      return next(`${specifier}.ts`, context);
    }
    throw err;
  }
}
