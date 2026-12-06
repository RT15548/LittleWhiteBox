// These are failure facts exposed by host tools. Never spread a thrown object:
// clients can attach request headers, configuration, and workspace snapshots.
export function hostToolErrorFacts(error) {
    return {
        ...(typeof error?.code === 'string' ? { code: error.code } : {}),
        ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
        ...(Array.isArray(error?.conflictPaths) ? { conflictPaths: error.conflictPaths } : {}),
    };
}
