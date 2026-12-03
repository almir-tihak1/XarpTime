using 'main.bicep'

// Fill these in before the first deployment (docs/azure.md, step 3). The deployment refuses empty ones.
param name = 'xarp-time'
param entraClientId = ''
param firstAdminEmail = ''
param firstAdminName = ''
param githubRepository = 'almir-tihak1/XarpTime'

// Secrets come from environment variables of the shell that deploys, so they are never written in a file.
param entraClientSecret = readEnvironmentVariable('XARP_ENTRA_CLIENT_SECRET', '')
param databaseAdminPassword = readEnvironmentVariable('XARP_DATABASE_PASSWORD', '')
