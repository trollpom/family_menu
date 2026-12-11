CREATE TABLE `catalog_job_parts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` text NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `catalog_jobs`(`source_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `catalog_job_parts_source` ON `catalog_job_parts` (`source_id`,`id`);--> statement-breakpoint
CREATE INDEX `products_source_version` ON `products` (`source_id`,`updated_at`);