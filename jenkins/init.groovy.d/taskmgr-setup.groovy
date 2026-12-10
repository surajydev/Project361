// =============================================================================
// Jenkins first-start configuration for the EC2 deployment (runs on every start,
// idempotent). Copied to $JENKINS_HOME/init.groovy.d/ by the setup steps.
//
// Inputs (created on the host, never committed):
//   $JENKINS_HOME/taskmgr-setup/admin-password   admin password (plain text, chmod 600)
//   $JENKINS_HOME/taskmgr-setup/app.env          production .env for the deploy step
//   $JENKINS_HOME/taskmgr-setup/jenkins-url      public URL, e.g. http://1.2.3.4:8081/
//   $JENKINS_HOME/taskmgr-setup/repo-url         (optional) Git URL to build, e.g.
//                                                https://github.com/<you>/<repo>.git
// The app.env file is imported as the "taskmgr-env-file" secret-file credential
// and then deleted.
// =============================================================================
import jenkins.model.Jenkins
import jenkins.model.JenkinsLocationConfiguration
import hudson.security.HudsonPrivateSecurityRealm
import hudson.security.FullControlOnceLoggedInAuthorizationStrategy
import hudson.triggers.SCMTrigger
import hudson.plugins.git.GitSCM
import hudson.plugins.git.BranchSpec
import hudson.plugins.git.UserRemoteConfig
import com.cloudbees.plugins.credentials.CredentialsScope
import com.cloudbees.plugins.credentials.SystemCredentialsProvider
import com.cloudbees.plugins.credentials.SecretBytes
import org.jenkinsci.plugins.plaincredentials.impl.FileCredentialsImpl
import org.jenkinsci.plugins.workflow.job.WorkflowJob
import org.jenkinsci.plugins.workflow.cps.CpsScmFlowDefinition

def j = Jenkins.get()
def setupDir = new File(j.rootDir, 'taskmgr-setup')

// --- Security: one admin user, no anonymous access ---------------------------
def pwFile = new File(setupDir, 'admin-password')
if (pwFile.exists() && !(j.getSecurityRealm() instanceof HudsonPrivateSecurityRealm)) {
  def realm = new HudsonPrivateSecurityRealm(false)
  realm.createAccount('admin', pwFile.text.trim())
  j.setSecurityRealm(realm)
  def strategy = new FullControlOnceLoggedInAuthorizationStrategy()
  strategy.setAllowAnonymousRead(false)
  j.setAuthorizationStrategy(strategy)
}
j.setNumExecutors(1)   // one build at a time on a small host

// --- Public URL -----------------------------------------------------------------
def urlFile = new File(setupDir, 'jenkins-url')
if (urlFile.exists()) {
  def loc = JenkinsLocationConfiguration.get()
  loc.setUrl(urlFile.text.trim())
  loc.save()
}

// --- Credential: production .env as a secret file -------------------------------
def envFile = new File(setupDir, 'app.env')
if (envFile.exists()) {
  def store = SystemCredentialsProvider.getInstance()
  def creds = store.getCredentials()
  // The store is a CopyOnWriteArrayList: its iterator cannot remove, so collect first.
  creds.removeAll(creds.findAll { it.id == 'taskmgr-env-file' })
  creds.add(new FileCredentialsImpl(CredentialsScope.GLOBAL, 'taskmgr-env-file',
      'Production .env for the deploy stage', 'app.env', SecretBytes.fromBytes(envFile.bytes)))
  store.save()
  envFile.delete()
}

// --- Pipeline job --------------------------------------------------------------
// Source: $JENKINS_HOME/taskmgr-setup/repo-url (e.g. a public GitHub repository),
// otherwise the bare repository on the host. A GitHub webhook
// (https://<jenkins>/github-webhook/) starts a build immediately on push;
// polling is the fallback if a webhook delivery is missed.
def repoFile = new File(setupDir, 'repo-url')
def repoUrl = repoFile.exists() ? repoFile.text.trim() : 'file:///srv/git/taskmgr.git'
def isGitHub = repoUrl.contains('github.com')

def jobName = 'taskmgr-pipeline'
def job = j.getItem(jobName)
if (job == null) {
  job = j.createProject(WorkflowJob, jobName)
}
job.setDescription("DevOps Task Manager: test, build, deploy and verify on every push to main (${repoUrl})")
def scm = new GitSCM(
    [new UserRemoteConfig(repoUrl, 'origin', null, null)],
    [new BranchSpec('*/main')], null, null, [])
def definition = new CpsScmFlowDefinition(scm, 'Jenkinsfile')
definition.setLightweight(true)
job.setDefinition(definition)

job.getTriggers().clear()
def triggers = [new SCMTrigger(isGitHub ? 'H/5 * * * *' : '* * * * *')]
if (isGitHub) {
  // From the "github" plugin; loaded by name so the script also works without it.
  def loader = j.pluginManager.uberClassLoader
  triggers << loader.loadClass('com.cloudbees.jenkins.GitHubPushTrigger').getDeclaredConstructor().newInstance()
  def propClass = loader.loadClass('com.coravy.hudson.plugins.github.GithubProjectProperty')
  if (job.getProperty(propClass) == null) {
    job.addProperty(propClass.getConstructor(String).newInstance(repoUrl.replaceAll(/\.git$/, '')))
  }
}
triggers.each { job.addTrigger(it) }
job.save()
triggers.each { it.start(job, true) }

j.save()
println '[taskmgr-setup] Jenkins configured: admin user, taskmgr-env-file, taskmgr-pipeline'
