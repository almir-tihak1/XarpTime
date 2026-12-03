// Xarp Tec Time on Azure: one web app, one PostgreSQL server that only the app can reach, secrets in Key Vault,
// logs in Log Analytics, and an identity that lets GitHub Actions deploy without a stored password.
// How to run it: docs/azure.md.

targetScope = 'resourceGroup'

@description('Short name for the resources, lowercase letters, digits and hyphens. The app is at https://<name>.azurewebsites.net, so it must be free in all of Azure.')
@minLength(3)
@maxLength(30)
param name string

@description('Azure region. Default: the resource group\'s.')
param location string = resourceGroup().location

@description('Directory (tenant) id of the company\'s Microsoft Entra ID. Default: the directory of this subscription.')
param entraTenantId string = tenant().tenantId

@description('Application (client) id of the app registration for sign-in (docs/azure.md, step 2).')
@minLength(36)
param entraClientId string

@secure()
@minLength(10)
@description('Client secret of that app registration. Stored only in Key Vault.')
param entraClientSecret string

@description('E-mail of the first admin. Added only while the database has nobody in it; they sign in with Microsoft and add everyone else.')
@minLength(3)
param firstAdminEmail string

@description('Name of the first admin. Default: the part of the e-mail before @.')
param firstAdminName string = ''

@description('User name of the database administrator, which the app uses.')
param databaseAdminLogin string = 'xarpadmin'

@secure()
@minLength(16)
@description('Password of the database administrator. Stored only in Key Vault; nobody needs to type it again.')
param databaseAdminPassword string

@description('GitHub repository allowed to deploy, as owner/name, through its "production" environment. Empty: no deployment identity.')
param githubRepository string = ''

@description('Days of database backups to keep. Any moment in this window can be restored.')
@minValue(7)
@maxValue(35)
param backupRetentionDays int = 35

@description('Name of the database server. Change it only after a restore, to the restored server\'s name (docs/azure.md, "Restoring").')
param databaseServerName string = '${name}-db-${take(uniqueString(resourceGroup().id), 6)}'

var suffix = uniqueString(resourceGroup().id)
var databaseName = 'xarptime'
// Letters and digits only, so the name never ends with a hyphen when it is cut to Key Vault's 24 characters.
var keyVaultName = take('kv${replace(name, '-', '')}${suffix}', 24)

// Built-in roles.
var keyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'
var websiteContributor = 'de139f84-1756-47ae-9be6-808fbbe84772'

// ---------------------------------------------------------------------------------------------------------------
// Network: the app reaches the database inside a private network; the database has no address on the internet.

resource network 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: '${name}-net'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.40.0.0/16'] }
    subnets: [
      {
        name: 'app'
        properties: {
          addressPrefix: '10.40.1.0/24'
          delegations: [{ name: 'web', properties: { serviceName: 'Microsoft.Web/serverFarms' } }]
        }
      }
      {
        name: 'database'
        properties: {
          addressPrefix: '10.40.2.0/24'
          delegations: [{ name: 'postgres', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }]
        }
      }
    ]
  }
}

resource appSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' existing = {
  parent: network
  name: 'app'
}

resource databaseSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' existing = {
  parent: network
  name: 'database'
}

resource databaseDns 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: '${name}.private.postgres.database.azure.com'
  location: 'global'
}

resource databaseDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: databaseDns
  name: '${name}-net'
  location: 'global'
  properties: {
    virtualNetwork: { id: network.id }
    registrationEnabled: false
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Logs: requests, the app's own log and the database's, kept 30 days.

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${name}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Database: PostgreSQL 18, the smallest size, with 35 days of point-in-time backups.

resource databaseServer 'Microsoft.DBforPostgreSQL/flexibleServers@2025-08-01' = {
  name: databaseServerName
  location: location
  sku: {
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  properties: {
    version: '18'
    administratorLogin: databaseAdminLogin
    administratorLoginPassword: databaseAdminPassword
    authConfig: {
      passwordAuth: 'Enabled'
      activeDirectoryAuth: 'Disabled'
    }
    storage: { storageSizeGB: 32 }
    backup: {
      backupRetentionDays: backupRetentionDays
      geoRedundantBackup: 'Disabled'
    }
    network: {
      delegatedSubnetResourceId: databaseSubnet.id
      privateDnsZoneArmResourceId: databaseDns.id
      publicNetworkAccess: 'Disabled'
    }
    highAvailability: { mode: 'Disabled' }
  }
  dependsOn: [databaseDnsLink]
}

// The extensions the app creates in its first migration: overlap checks, task search, search without accents.
resource databaseExtensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2025-08-01' = {
  parent: databaseServer
  name: 'azure.extensions'
  properties: {
    value: 'BTREE_GIST,PG_TRGM,UNACCENT'
    source: 'user-override'
  }
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2025-08-01' = {
  parent: databaseServer
  name: databaseName
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
  // One change at a time: the server refuses a second while it applies the first.
  dependsOn: [databaseExtensions]
}

// The server and its data cannot be deleted by accident: the lock has to be removed first, on purpose.
resource databaseLock 'Microsoft.Authorization/locks@2020-05-01' = {
  name: 'keep-the-database'
  scope: databaseServer
  properties: {
    level: 'CanNotDelete'
    notes: 'Holds everyone\'s hours and absences. Remove this lock only to delete the server on purpose.'
  }
}

resource databaseDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'logs'
  scope: databaseServer
  properties: {
    workspaceId: logs.id
    logs: [{ category: 'PostgreSQLLogs', enabled: true }]
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Secrets: only the app can read them, with its own identity.

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 30
    enablePurgeProtection: true
  }
}

resource databaseSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: keyVault
  name: 'database-connection'
  properties: {
    // VerifyFull: the connection is encrypted and the server must prove it is the one named here.
    value: 'Host=${databaseServer.properties.fullyQualifiedDomainName};Port=5432;Database=${databaseName};Username=${databaseAdminLogin};Password=${databaseAdminPassword};SSL Mode=VerifyFull'
  }
}

resource entraSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: keyVault
  name: 'entra-client-secret'
  properties: { value: entraClientSecret }
}

// ---------------------------------------------------------------------------------------------------------------
// The app: .NET 10 on Linux, HTTPS only, every outgoing connection through the private network.

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: '${name}-plan'
  location: location
  kind: 'linux'
  sku: {
    name: 'B1'
    tier: 'Basic'
  }
  properties: { reserved: true }
}

resource app 'Microsoft.Web/sites@2024-04-01' = {
  name: name
  location: location
  kind: 'app,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    virtualNetworkSubnetId: appSubnet.id
    keyVaultReferenceIdentity: 'SystemAssigned'
    siteConfig: {
      linuxFxVersion: 'DOTNETCORE|10.0'
      appCommandLine: 'dotnet XarpTime.Api.dll'
      alwaysOn: true
      http20Enabled: true
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      ftpsState: 'Disabled'
      healthCheckPath: '/health'
      vnetRouteAllEnabled: true
      appSettings: [
        { name: 'ASPNETCORE_ENVIRONMENT', value: 'Production' }
        // Azure ends HTTPS in front of the app; this lets the app see the original address and scheme.
        { name: 'ASPNETCORE_FORWARDEDHEADERS_ENABLED', value: 'true' }
        { name: 'ConnectionStrings__Database', value: '@Microsoft.KeyVault(SecretUri=${databaseSecret.properties.secretUri})' }
        { name: 'Entra__TenantId', value: entraTenantId }
        { name: 'Entra__ClientId', value: entraClientId }
        { name: 'Entra__ClientSecret', value: '@Microsoft.KeyVault(SecretUri=${entraSecret.properties.secretUri})' }
        { name: 'Setup__FirstAdminEmail', value: firstAdminEmail }
        { name: 'Setup__FirstAdminName', value: firstAdminName }
      ]
    }
  }
}

// No FTP and no deployment passwords: GitHub deploys with a short-lived Microsoft token instead.
resource noFtp 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = {
  parent: app
  name: 'ftp'
  properties: { allow: false }
}

resource noDeployPassword 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = {
  parent: app
  name: 'scm'
  properties: { allow: false }
}

resource appReadsSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, app.id, keyVaultSecretsUser)
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultSecretsUser)
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource appDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'logs'
  scope: app
  properties: {
    workspaceId: logs.id
    logs: [
      { category: 'AppServiceHTTPLogs', enabled: true }
      { category: 'AppServiceConsoleLogs', enabled: true }
      { category: 'AppServicePlatformLogs', enabled: true }
    ]
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Deployment from GitHub Actions: GitHub proves which repository and environment asks, Azure trusts only that one,
// and the identity may only deploy this app.

resource deployer 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = if (!empty(githubRepository)) {
  name: '${name}-deploy'
  location: location
}

resource deployerTrustsGitHub 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = if (!empty(githubRepository)) {
  parent: deployer
  name: 'github-production'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubRepository}:environment:production'
    audiences: ['api://AzureADTokenExchange']
  }
}

resource deployerMayDeploy 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(githubRepository)) {
  name: guid(app.id, '${name}-deploy', websiteContributor)
  scope: app
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', websiteContributor)
    principalId: deployer!.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------------------------------------------------------

@description('The app\'s address.')
output appUrl string = 'https://${app.properties.defaultHostName}'

@description('Redirect URI to enter in the Entra app registration.')
output signInRedirectUri string = 'https://${app.properties.defaultHostName}/signin-oidc'

@description('For GitHub: repository variable AZURE_CLIENT_ID.')
output deployClientId string = empty(githubRepository) ? '' : deployer!.properties.clientId

@description('For GitHub: repository variable AZURE_TENANT_ID.')
output tenantId string = tenant().tenantId

@description('For GitHub: repository variable AZURE_SUBSCRIPTION_ID.')
output subscriptionId string = subscription().subscriptionId

@description('For GitHub: repository variable AZURE_WEBAPP_NAME.')
output appName string = app.name

output databaseServerName string = databaseServer.name
output keyVaultName string = keyVault.name
