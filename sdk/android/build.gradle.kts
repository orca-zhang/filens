import groovy.json.JsonSlurper
import org.gradle.api.publish.PublishingExtension
import org.gradle.api.publish.maven.MavenPublication

plugins {
    id("com.android.library") version "8.7.3" apply false
}

val sdkManifest = layout.projectDirectory.file("../release.json").takeIf { it.asFile.isFile }
    ?: layout.projectDirectory.file("../../manifest.json")
val sdkVersion = providers.fileContents(sdkManifest).asText.map {
    (JsonSlurper().parseText(it) as Map<*, *>)["version"] as String
}
val sdkRepository = layout.buildDirectory.dir("maven")

project(":filens-preview") {
    pluginManager.apply("maven-publish")
    extensions.configure<PublishingExtension> {
        repositories.maven {
            name = "sdk"
            url = uri(sdkRepository)
        }
    }
    components.matching { it.name == "release" }.all {
        val release = this
        extensions.configure<PublishingExtension> {
            publications.register<MavenPublication>("release") {
                groupId = "app.filens"
                artifactId = "filens-preview"
                version = sdkVersion.get()
                from(release)
                pom {
                    name.set("FiLens Android Preview SDK")
                    description.set("Offline file preview backed by the shared FiLens frontend runtime.")
                    url.set("https://github.com/orca-zhang/filens")
                    licenses {
                        license {
                            name.set("MIT")
                            url.set("https://opensource.org/license/mit")
                        }
                    }
                }
            }
        }
    }
}
